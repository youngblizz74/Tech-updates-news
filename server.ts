import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const API_FOOTBALL_KEY = (process.env.API_FOOTBALL_KEY || '').trim();

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();
function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}
function setCached<T>(key: string, value: T, ttlMs: number): T {
  if (cache.size > 250) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

const STANDINGS_LEAGUES: Record<string, { name: string; short: string; badge: string; espn?: string; apiFootballId?: number }> = {
  'eng.1': { name: 'Premier League', short: 'EPL', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png', espn: 'eng.1' },
  'esp.1': { name: 'La Liga', short: 'La Liga', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png', espn: 'esp.1' },
  'ita.1': { name: 'Serie A', short: 'Serie A', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png', espn: 'ita.1' },
  'ger.1': { name: 'Bundesliga', short: 'Bundesliga', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png', espn: 'ger.1' },
  'ksa.1': { name: 'Saudi Pro League', short: 'Saudi Pro', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2488.png', espn: 'ksa.1' },
  'fra.1': { name: 'Ligue 1', short: 'Ligue 1', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png', espn: 'fra.1' },
  'uefa.champions': { name: 'UEFA Champions League', short: 'UCL', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png', espn: 'uefa.champions' },
  'caf.champions': { name: 'CAF Champions League', short: 'CAF CL', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/671.png', espn: 'caf.champions' },
  'ned.1': { name: 'Eredivisie', short: 'Eredivisie', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/11.png', espn: 'ned.1' },
  'por.1': { name: 'Primeira Liga', short: 'Portugal', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/14.png', espn: 'por.1' },
  'bra.1': { name: 'Brasileirão', short: 'Brazil', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/85.png', espn: 'bra.1' },
  'usa.1': { name: 'MLS', short: 'MLS', badge: 'https://a.espncdn.com/i/leaguelogos/soccer/500/19.png', espn: 'usa.1' },
  'tan.1': { name: 'Tanzania Ligi Kuu Bara', short: 'Ligi Kuu', badge: '/assets/logos/tanzania-nbc-premier-league.png', apiFootballId: 567 },
};

const NEWS_CATEGORIES: Record<string, { label: string; espn: string }> = {
  all: { label: 'Zote', espn: 'all' },
  'eng.1': { label: 'Premier League', espn: 'eng.1' },
  'esp.1': { label: 'La Liga', espn: 'esp.1' },
  'ita.1': { label: 'Serie A', espn: 'ita.1' },
  'ger.1': { label: 'Bundesliga', espn: 'ger.1' },
  'ksa.1': { label: 'Saudi Pro', espn: 'ksa.1' },
  'uefa.champions': { label: 'Champions League', espn: 'uefa.champions' },
  'caf.champions': { label: 'Afrika (CAF)', espn: 'caf.champions' },
};

const LEAGUE_NAME_TO_ESPN: Array<[RegExp, string]> = [
  [/tanzania|ligi kuu|nbc premier/i, 'tan.1'],
  [/champions league.*caf|caf.*champions/i, 'caf.champions'],
  [/uefa champions|\bucl\b/i, 'uefa.champions'],
  [/europa league/i, 'uefa.europa'],
  [/premier league|english premier|\bepl\b/i, 'eng.1'],
  [/la liga|primera div/i, 'esp.1'],
  [/serie a(?!.*brazil|.*bras)/i, 'ita.1'],
  [/2\.?\s*bundesliga/i, 'ger.2'],
  [/bundesliga/i, 'ger.1'],
  [/ligue 1/i, 'fra.1'],
  [/saudi|roshn/i, 'ksa.1'],
  [/eredivisie/i, 'ned.1'],
  [/primeira liga|portugal/i, 'por.1'],
  [/brasileir|brazil/i, 'bra.1'],
  [/\bmls\b|major league soccer/i, 'usa.1'],
  [/super lig|turkey/i, 'tur.1'],
  [/scottish|premiership/i, 'sco.1'],
  [/championship/i, 'eng.2'],
  [/fa cup/i, 'eng.fa'],
  [/efl cup|carabao/i, 'eng.league_cup'],
  [/copa del rey/i, 'esp.copa_del_rey'],
  [/coppa italia/i, 'ita.coppa_italia'],
  [/dfb[- ]?pokal/i, 'ger.dfb_pokal'],
];

const ALLOWED_SUMMARY_SLUGS = new Set([
  'eng.1', 'eng.2', 'eng.fa', 'eng.league_cup',
  'esp.1', 'esp.copa_del_rey',
  'ita.1', 'ita.coppa_italia',
  'ger.1', 'ger.2', 'ger.dfb_pokal',
  'fra.1', 'ksa.1', 'ned.1', 'por.1', 'bra.1', 'usa.1', 'tur.1', 'sco.1',
  'uefa.champions', 'uefa.europa', 'caf.champions',
]);

function stripHtml(value: unknown, maxLen = 400): string {
  const s = typeof value === 'string' ? value : '';
  return s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch {
    return '';
  }
}

function normalizeTeamName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|sc|cf|afc|ac|as|ssc|rc|rcd|cd|ud|sd|club|de|la|the|women|ladies|u21|u23|b)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function teamsMatch(queryName: string, apiName: string): boolean {
  const q = normalizeTeamName(queryName);
  const a = normalizeTeamName(apiName);
  if (!q || !a) return false;
  if (q === a) return true;
  if (q.length >= 4 && a.includes(q)) return true;
  if (a.length >= 4 && q.includes(a)) return true;
  const qt = q.split(' ').filter((w) => w.length >= 4);
  const at = a.split(' ').filter((w) => w.length >= 4);
  return qt.some((w) => at.includes(w));
}

function detectEspnSlug(leagueName: string): string {
  for (const [re, slug] of LEAGUE_NAME_TO_ESPN) {
    if (re.test(leagueName)) return slug;
  }
  return '';
}

async function fetchJson(url: string, headers: Record<string, string> = {}, timeoutMs = 8000): Promise<any> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'JOSETECH-SPORT-TIPS/1.0', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
  return res.json();
}

function parseStatMap(stats: any[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of stats || []) {
    if (s && typeof s.name === 'string') {
      const n = Number(s.value);
      out[s.name] = Number.isFinite(n) ? n : 0;
    }
  }
  return out;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, apiFootballConfigured: Boolean(API_FOOTBALL_KEY) });
});

app.get('/api/leagues', (_req: Request, res: Response) => {
  const list = Object.entries(STANDINGS_LEAGUES).map(([slug, meta]) => ({
    slug,
    name: meta.name,
    short: meta.short,
    badge: meta.badge,
    liveSupported: Boolean(meta.espn || (meta.apiFootballId && API_FOOTBALL_KEY)),
  }));
  res.json({ leagues: list });
});

app.get('/api/standings', async (req: Request, res: Response) => {
  const rawSlug = typeof req.query.league === 'string' ? req.query.league.trim() : 'eng.1';
  const meta = Object.prototype.hasOwnProperty.call(STANDINGS_LEAGUES, rawSlug) ? STANDINGS_LEAGUES[rawSlug] : null;
  if (!meta) {
    res.status(400).json({ available: false, error: 'Invalid league slug.' });
    return;
  }

  const cacheKey = `standings:${rawSlug}`;
  const cached = getCached<any>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    if (meta.apiFootballId) {
      if (!API_FOOTBALL_KEY) {
        res.json({
          available: false,
          league: rawSlug,
          leagueName: meta.name,
          badge: meta.badge,
          source: 'API-Football',
          reason: 'Msimamo halisi wa Tanzania Ligi Kuu Bara unahitaji API_FOOTBALL_KEY kuwekwa kwenye seva.',
          groups: [],
        });
        return;
      }
      const season = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
      const url = `https://v3.football.api-sports.io/standings?league=${meta.apiFootballId}&season=${season}`;
      const json = await fetchJson(url, { 'x-apisports-key': API_FOOTBALL_KEY });
      const standingsLists: any[][] = json?.response?.[0]?.league?.standings || [];
      const groups = standingsLists.map((rows, gi) => ({
        name: standingsLists.length > 1 ? `Kundi ${gi + 1}` : meta.name,
        rows: rows.map((r: any) => ({
          rank: Number(r.rank) || 0,
          team: stripHtml(r.team?.name, 80),
          logo: safeHttpsUrl(r.team?.logo),
          played: Number(r.all?.played) || 0,
          wins: Number(r.all?.win) || 0,
          draws: Number(r.all?.draw) || 0,
          losses: Number(r.all?.lose) || 0,
          gf: Number(r.all?.goals?.for) || 0,
          ga: Number(r.all?.goals?.against) || 0,
          gd: Number(r.goalsDiff) || 0,
          points: Number(r.points) || 0,
          form: stripHtml(r.form, 10),
        })),
      }));
      const payload = {
        available: groups.some((g) => g.rows.length > 0),
        league: rawSlug,
        leagueName: meta.name,
        season: `${season}/${season + 1}`,
        badge: meta.badge,
        source: 'API-Football',
        groups,
      };
      res.json(setCached(cacheKey, payload, 5 * 60_000));
      return;
    }

    const url = `https://site.api.espn.com/apis/v2/sports/soccer/${encodeURIComponent(meta.espn!)}/standings`;
    const json = await fetchJson(url);
    const children: any[] = Array.isArray(json?.children) ? json.children : json?.standings ? [json] : [];
    const groups = children
      .map((child) => {
        const entries: any[] = child?.standings?.entries || [];
        return {
          name: stripHtml(child?.name || meta.name, 80),
          rows: entries.map((e: any, idx: number) => {
            const st = parseStatMap(e?.stats || []);
            const logo = safeHttpsUrl(e?.team?.logos?.[0]?.href);
            return {
              rank: st.rank || idx + 1,
              team: stripHtml(e?.team?.displayName || e?.team?.name, 80),
              logo,
              played: st.gamesPlayed || 0,
              wins: st.wins || 0,
              draws: st.ties || 0,
              losses: st.losses || 0,
              gf: st.pointsFor || 0,
              ga: st.pointsAgainst || 0,
              gd: st.pointDifferential || 0,
              points: st.points || 0,
              form: '',
            };
          }).sort((a, b) => a.rank - b.rank),
        };
      })
      .filter((g) => g.rows.length > 0);

    const payload = {
      available: groups.length > 0,
      league: rawSlug,
      leagueName: meta.name,
      season: stripHtml(json?.season?.displayName || json?.children?.[0]?.standings?.seasonDisplayName || '', 60),
      badge: meta.badge,
      source: 'ESPN Live Data',
      groups,
    };
    res.json(setCached(cacheKey, payload, 5 * 60_000));
  } catch (err) {
    res.status(502).json({
      available: false,
      league: rawSlug,
      leagueName: meta.name,
      badge: meta.badge,
      reason: 'Imeshindikana kupata msimamo kwa sasa. Jaribu tena baadaye.',
      groups: [],
    });
  }
});

app.get('/api/news', async (req: Request, res: Response) => {
  const rawCat = typeof req.query.league === 'string' ? req.query.league.trim() : 'all';
  const catMeta = Object.prototype.hasOwnProperty.call(NEWS_CATEGORIES, rawCat) ? NEWS_CATEGORIES[rawCat] : null;
  if (!catMeta) {
    res.status(400).json({ available: false, error: 'Invalid news category.' });
    return;
  }

  const cacheKey = `news:${rawCat}`;
  const cached = getCached<any>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(catMeta.espn)}/news?limit=18`;
    const json = await fetchJson(url);
    const articles = (Array.isArray(json?.articles) ? json.articles : [])
      .map((a: any) => ({
        headline: stripHtml(a?.headline, 180),
        description: stripHtml(a?.description, 320),
        published: typeof a?.published === 'string' ? a.published : '',
        source: stripHtml(a?.byline || 'ESPN', 60) || 'ESPN',
        image: safeHttpsUrl(a?.images?.[0]?.url),
        url: safeHttpsUrl(a?.links?.web?.href),
        category: catMeta.label,
      }))
      .filter((a: any) => a.headline && a.url);

    const payload = {
      available: articles.length > 0,
      category: rawCat,
      categories: Object.entries(NEWS_CATEGORIES).map(([key, c]) => ({ key, label: c.label })),
      source: 'ESPN Soccer News',
      articles,
    };
    res.json(setCached(cacheKey, payload, 10 * 60_000));
  } catch {
    res.status(502).json({
      available: false,
      category: rawCat,
      categories: Object.entries(NEWS_CATEGORIES).map(([key, c]) => ({ key, label: c.label })),
      articles: [],
      reason: 'Imeshindikana kupata habari mpya kwa sasa.',
    });
  }
});

const STAT_LABELS: Array<[string, string]> = [
  ['possessionPct', 'Umiliki wa mpira (%)'],
  ['totalShots', 'Jumla ya mashuti'],
  ['shotsOnTarget', 'Mashuti langoni'],
  ['wonCorners', 'Kona'],
  ['foulsCommitted', 'Faulo'],
  ['yellowCards', 'Kadi za njano'],
  ['redCards', 'Kadi nyekundu'],
  ['offsides', 'Offside'],
  ['saves', 'Okoa za kipa'],
  ['accuratePasses', 'Pasi sahihi'],
];

app.get('/api/match-summary', async (req: Request, res: Response) => {
  const home = stripHtml(req.query.home, 80);
  const away = stripHtml(req.query.away, 80);
  const leagueHint = stripHtml(req.query.league, 100);
  const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  const dateParam = /^\d{8}$/.test(rawDate) ? rawDate : '';

  if (!home || !away) {
    res.status(400).json({ available: false, error: 'Missing home or away team.' });
    return;
  }

  const cacheKey = `summary:${normalizeTeamName(home)}:${normalizeTeamName(away)}:${dateParam}`;
  const cached = getCached<any>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const detected = detectEspnSlug(leagueHint);
  const candidateSlugs: string[] = [];
  if (detected && ALLOWED_SUMMARY_SLUGS.has(detected)) candidateSlugs.push(detected);
  for (const fallback of ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'ksa.1', 'fra.1', 'uefa.champions', 'caf.champions']) {
    if (!candidateSlugs.includes(fallback)) candidateSlugs.push(fallback);
  }

  try {
    let matchedSlug = '';
    let matchedEventId = '';
    const dateSuffix = dateParam ? `?dates=${dateParam}` : '';

    // Search candidate leagues (detected first, max 6 parallel lookups to stay fast)
    const searchSlugs = detected && ALLOWED_SUMMARY_SLUGS.has(detected) ? [detected] : candidateSlugs.slice(0, 6);
    const results = await Promise.allSettled(
      searchSlugs.map(async (slug) => {
        const sb = await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/scoreboard${dateSuffix}`, {}, 6000);
        const events: any[] = sb?.events || [];
        for (const ev of events) {
          const comps = ev?.competitions?.[0]?.competitors || [];
          const hTeam = comps.find((c: any) => c.homeAway === 'home')?.team?.displayName || '';
          const aTeam = comps.find((c: any) => c.homeAway === 'away')?.team?.displayName || '';
          if ((teamsMatch(home, hTeam) && teamsMatch(away, aTeam)) || (teamsMatch(home, aTeam) && teamsMatch(away, hTeam))) {
            return { slug, eventId: String(ev.id) };
          }
        }
        return null;
      })
    );
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        matchedSlug = r.value.slug;
        matchedEventId = r.value.eventId;
        break;
      }
    }

    if (!matchedEventId) {
      const miss = {
        available: false,
        reason: 'Takwimu na lineup halisi hazipatikani kwa mechi hii kwenye chanzo cha ESPN.',
        stats: [],
        rosters: [],
        events: [],
      };
      res.json(setCached(cacheKey, miss, 2 * 60_000));
      return;
    }

    const summary = await fetchJson(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(matchedSlug)}/summary?event=${encodeURIComponent(matchedEventId)}`,
      {},
      8000
    );

    const bsTeams: any[] = summary?.boxscore?.teams || [];
    const homeBs = bsTeams.find((t) => t.homeAway === 'home') || bsTeams[0];
    const awayBs = bsTeams.find((t) => t.homeAway === 'away') || bsTeams[1];

    const hStats: Record<string, string> = {};
    const aStats: Record<string, string> = {};
    for (const s of homeBs?.statistics || []) hStats[s.name] = String(s.displayValue ?? '');
    for (const s of awayBs?.statistics || []) aStats[s.name] = String(s.displayValue ?? '');

    const stats = STAT_LABELS
      .filter(([key]) => hStats[key] !== undefined && aStats[key] !== undefined && (hStats[key] !== '' || aStats[key] !== ''))
      .map(([key, label]) => ({
        key,
        label,
        home: stripHtml(hStats[key], 20),
        away: stripHtml(aStats[key], 20),
        homeNum: Number.parseFloat(hStats[key]) || 0,
        awayNum: Number.parseFloat(aStats[key]) || 0,
      }));

    const rosters = (Array.isArray(summary?.rosters) ? summary.rosters : []).map((r: any) => ({
      side: r?.homeAway === 'away' ? 'away' : 'home',
      team: stripHtml(r?.team?.displayName || '', 80),
      logo: safeHttpsUrl(r?.team?.logo),
      formation: stripHtml(r?.formation || '', 20),
      starters: (Array.isArray(r?.roster) ? r.roster : [])
        .filter((p: any) => p?.starter)
        .map((p: any) => ({
          name: stripHtml(p?.athlete?.displayName || p?.athlete?.shortName, 60),
          jersey: stripHtml(p?.jersey || '', 6),
          position: stripHtml(p?.position?.abbreviation || '', 12),
        })),
      subs: (Array.isArray(r?.roster) ? r.roster : [])
        .filter((p: any) => !p?.starter)
        .slice(0, 12)
        .map((p: any) => ({
          name: stripHtml(p?.athlete?.displayName || p?.athlete?.shortName, 60),
          jersey: stripHtml(p?.jersey || '', 6),
          position: stripHtml(p?.position?.abbreviation || '', 12),
        })),
    }));

    const events = (Array.isArray(summary?.keyEvents) ? summary.keyEvents : [])
      .filter((e: any) => e?.text)
      .slice(-24)
      .map((e: any) => ({
        clock: stripHtml(e?.clock?.displayValue || '', 12),
        type: stripHtml(e?.type?.text || '', 40),
        team: stripHtml(e?.team?.displayName || '', 60),
        text: stripHtml(e?.text || '', 180),
        isScore: Boolean(e?.scoringPlay),
      }));

    const venue = stripHtml(summary?.gameInfo?.venue?.fullName || '', 100);
    const attendance = Number(summary?.gameInfo?.attendance) || 0;

    const payload = {
      available: Boolean(stats.length || rosters.some((r: any) => r.starters.length) || events.length),
      source: 'ESPN Live Data',
      leagueSlug: matchedSlug,
      eventId: matchedEventId,
      homeTeam: stripHtml(homeBs?.team?.displayName || home, 80),
      awayTeam: stripHtml(awayBs?.team?.displayName || away, 80),
      venue,
      attendance,
      stats,
      rosters,
      events,
    };
    res.json(setCached(cacheKey, payload, 90_000));
  } catch {
    res.status(502).json({
      available: false,
      reason: 'Imeshindikana kupata takwimu za mechi kwa sasa.',
      stats: [],
      rosters: [],
      events: [],
    });
  }
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) res.sendFile(indexFile);
      else res.status(404).send('Build not found');
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JOSETECH SPORT TIPS running on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
