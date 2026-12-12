// Records de points des joueuses : « record en LFB » et « record en carrière », d'après les pages « match par match »
// de basketlfb.com (une page par saison, toutes compétitions recensées : LBWL, playoffs, LF2, Coupe de France,
// coupes d'Europe). La carrière, c'est donc ce que basketlfb.com recense (saisons en France depuis 2018-19 environ) :
// les championnats étrangers et la NCAA n'y sont qu'en partie : le record en carrière n'est donné que pour une fiche
// couvrant au moins deux saisons passées.
//
// Une ligne de la saison en cours est un record si ses points sont au moins égaux au maximum de tous les matchs
// joués AVANT elle (saisons passées + matchs plus anciens de la saison). Égalité : « égale son record ».
// Un match de la saison sans date connue (Coupe de France : la page ne donne que le tour) compte comme antérieur :
// au pire on n'affiche pas un record, on n'en affiche jamais un faux.
//
// data/records.json garde les saisons passées (elles ne changent plus) et la saison en cours, relue seulement quand
// la joueuse a joué depuis la dernière lecture.
import fs from 'node:fs';
import { fetchText } from './http.mjs';

const SITE = 'https://basketlfb.com';
const FILE = 'data/records.json';
const SEASON = 2026;   // 2026-27 sur basketlfb.com
const FICHES = JSON.parse(fs.readFileSync('config/site.json', 'utf8')).lfb_fiches ?? {};   // noms différents
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (LFB-Performances-Tracker)' };

const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#039;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const isLfb = (league) => /^LBWL\b/.test(league);
const matchId = (url) => /\/match\/(\d+)/.exec(url ?? '')?.[1] ?? null;

// Lignes du tableau « match par match » : { date|null, match_id, opp, league, pts }
export function parseRows(html) {
  const rows = [];
  for (const table of html.split('<table class="table">').slice(1)) {
    for (const tr of table.split('</table>')[0].split('<tr').slice(1)) {
      const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      if (cells.length < 6) continue;
      const pts = Number(text(cells[5]));
      if (!Number.isFinite(pts) || text(cells[5]) === '') continue;
      const first = text(cells[0]);
      rows.push({
        date: /^\d{8}$/.test(first) ? `${first.slice(0, 4)}-${first.slice(4, 6)}-${first.slice(6)}` : null,
        match_id: matchId(/href="([^"]*\/match\/[^"]*)"/.exec(cells[3])?.[1]),
        opp: text(cells[1]),
        league: text(cells[2]),
        pts,
      });
    }
  }
  return rows;
}

const best = (rows) => rows.reduce((a, r) => (!a || r.pts > a.pts ? r : a), null);

// Numéro basketlfb.com de la joueuse, lu sur la page du match : lien « /joueur/<numéro>-<slug> » au slug identique
async function lfbId(game, playerId) {
  if (!game.links?.lfb) return null;
  const html = await fetchText(game.links.lfb, { ttl: 30 * 86400, headers: HEADERS });
  return new RegExp(`/joueur/(\\d+)-${playerId}"`).exec(html)?.[1] ?? null;
}

/**
 * Ajoute l.record = { lfb: 'new'|'equal', career: 'new'|'equal', prev_lfb, prev_career } aux lignes `wanted`
 * (joueuses à cartes) de la saison. Renvoie les erreurs (texte).
 */
export async function addRecords(games, wanted) {
  const errors = [];
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { players: {} };
  const byMatch = new Map(games.map((g) => [matchId(g.links?.lfb), g]).filter(([k]) => k));
  const ids = new Set(games.flatMap((g) => Object.values(g.lines ?? {})).filter(wanted).map((l) => l.player_id));

  for (const pid of ids) {
    const mine = games.filter((g) => g.lines?.[pid]?.stats);
    const lastPlayed = mine.at(-1)?.date;
    const rec = store.players[pid] ?? {};
    try {
      if (FICHES[pid] && rec.fiche !== FICHES[pid]) { rec.fiche = FICHES[pid]; rec.lfb_id = FICHES[pid].split('-')[0]; delete rec.past; }
      if (!rec.lfb_id) {
        for (const g of [...mine].reverse()) { rec.lfb_id = await lfbId(g, pid); if (rec.lfb_id) break; }
        if (!rec.lfb_id) { errors.push(`Records : fiche basketlfb.com de ${pid} introuvable`); continue; }
      }
      const url = (y) => `${SITE}/laboulangerewonderligue/saison-reguliere/joueur/match-par-match/${rec.fiche ?? `${rec.lfb_id}-${pid}`}/${y}`;
      if (!rec.past) {
        const page = await fetchText(url(SEASON), { ttl: 0, headers: HEADERS });
        const years = [...new Set([...page.matchAll(new RegExp(`/match-par-match/${rec.fiche ?? `${rec.lfb_id}-${pid}`}/(\\d{4})"`, 'g'))].map((m) => Number(m[1])))]
          .filter((y) => y < SEASON).sort();
        const all = [];
        for (const y of years) all.push(...parseRows(await fetchText(url(y), { ttl: 0, headers: HEADERS })).map((r) => ({ ...r, season: y })));
        const slim = (r) => (r ? { pts: r.pts, opp: r.opp, league: r.league, season: `${r.season}-${String(r.season + 1).slice(2)}` } : null);
        rec.past = { seasons: years, lfb: slim(best(all.filter((r) => isLfb(r.league)))), career: slim(best(all)) };
        rec.current = { read: null, rows: parseRows(page) };
        rec.current.read = new Date().toISOString().slice(0, 10);
      } else if (!rec.current?.read || (lastPlayed && lastPlayed >= rec.current.read)) {
        rec.current = { read: new Date().toISOString().slice(0, 10), rows: parseRows(await fetchText(url(SEASON), { ttl: 0, headers: HEADERS })) };
      }
      store.players[pid] = rec;
    } catch (e) {
      errors.push(`Records ${pid} : ${e.message}`);
      if (!rec.past) continue;   // fiche jamais lue : pas de record affiché
    }

    // dates des matchs de la saison : la page en donne pour l'Europe, nos données pour la LBWL
    const rows = (rec.current?.rows ?? []).map((r) => ({ ...r, date: r.date ?? byMatch.get(r.match_id)?.date ?? null }));
    for (const g of mine) {
      const l = g.lines[pid];
      const before = rows.filter((r) => r.match_id !== matchId(g.links?.lfb) && (r.date == null || r.date < g.date));
      // les matchs LBWL de nos données comptent aussi (la page basketlfb.com peut avoir un temps de retard)
      for (const o of mine) if (o.date < g.date && !before.some((r) => r.match_id === matchId(o.links?.lfb)))
        before.push({ pts: o.lines[pid].stats.pts, opp: (o.home.name === l.team ? o.away : o.home).name, league: 'LBWL', match_id: matchId(o.links?.lfb) });
      const cmp = (prevPast, rowsNow) => {
        const prev = [prevPast, ...rowsNow.map((r) => ({ pts: r.pts, opp: r.opp, league: r.league, season: '2026-27' }))]
          .filter(Boolean).reduce((a, r) => (!a || r.pts > a.pts ? r : a), null);
        if (!prev) return { flag: null, prev: null };   // tout premier match recensé : pas de « record »
        return { flag: l.stats.pts > prev.pts ? 'new' : l.stats.pts === prev.pts ? 'equal' : null, prev };
      };
      const lfb = cmp(rec.past?.lfb, before.filter((r) => isLfb(r.league)));
      // carrière : seulement si la fiche couvre au moins 2 saisons passées (une joueuse arrivée de NCAA ou de l'étranger
      // n'a que sa saison en cours sur basketlfb.com : son vrai record de carrière n'y est pas)
      const career = (rec.past?.seasons?.length ?? 0) >= 2 ? cmp(rec.past?.career, before) : { flag: null, prev: null };
      if (l.stats.pts > 0 && (lfb.flag || career.flag)) {
        l.record = { lfb: lfb.flag, career: career.flag, prev_lfb: lfb.prev, prev_career: career.prev, since: rec.past?.seasons?.[0] ?? SEASON };
      } else delete l.record;
    }
  }
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');
  return errors;
}
