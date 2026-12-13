// La Boulangère Wonderligue (LFB) — toutes les joueuses, match par match. Site statique, sans framework.
// Données : data/games.json, data/players.json, config/site.json.

const $main = document.getElementById('main');
const $tip = document.getElementById('tooltip');

const state = { players: [], byId: new Map(), games: [], config: {}, updated: null };

// ---------- utilitaires ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt1 = (n) => (Number.isFinite(n) ? n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–');
const pct = (m, a) => (a ? `${((100 * m) / a).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '–');
const noon = (ymd) => new Date(`${ymd}T12:00:00Z`);

const dateFR = (ymd, opts = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) =>
  noon(ymd).toLocaleDateString('fr-FR', { ...opts, timeZone: 'UTC' }).replace(/(^|\s)1 /, '$11er '); // « 1er novembre »
const dateShortFR = (ymd) => noon(ymd).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const timeParis = (utc) =>
  new Date(utc).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', ' h ');
const kickoff = (g) => (g.tipoff_utc ? `${timeParis(g.tipoff_utc)} (Paris)` : '');
const age = (dob) => {   // âge exact (anniversaire compris), date de Paris
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [ty, tm, td] = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }).split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
};

// Postes FIBA en français
const POSTES = {
  'Point Guard': 'Meneuse', 'Shooting Guard': 'Arrière', Guard: 'Arrière', 'Small Forward': 'Ailière',
  Forward: 'Ailière', 'Power Forward': 'Ailière forte', Center: 'Pivot',
  PG: 'Meneuse', SG: 'Arrière', G: 'Arrière', SF: 'Ailière', F: 'Ailière', PF: 'Ailière forte', C: 'Pivot',
};
const poste = (p) => POSTES[p] ?? p ?? '';
const compName = () => 'La Boulangère Wonderligue';
const teamName = (t) => t.name; // nom d'usage du club, tel que l'écrit le calendrier LFB
const compBadge = (g) => (g.round ? `<span class="badge comp" title="Journée ${g.round}">J${g.round}</span>` : '');
// Records de points (data/records.json, d'après les pages « match par match » de basketlfb.com)
const recordBadges = (l) => {
  const r = l.record;
  if (!r) return '';
  const was = (p) => (p ? `ancien record : ${p.pts} pts (${p.opp}, ${p.league}, ${p.season})` : '');
  const one = (flag, prev, label, scope) => (flag
    ? `<span class="badge record" title="${esc(`${flag === 'equal' ? 'Égale son' : 'Nouveau'} record de points ${scope} · ${was(prev)}`)}">${flag === 'equal' ? `Égale ${label.replace("Record", "record")}` : label}</span>`
    : '');
  return one(r.lfb, r.prev_lfb, 'Record LFB', 'en LFB')
    + one(r.career, r.prev_career, 'Record carrière', `en carrière (matchs recensés par basketlfb.com depuis ${r.since}-${String(r.since + 1).slice(2)})`);
};

// Mode éditeur : activé une fois par appareil en ouvrant le site avec ?admin (désactivé avec ?admin=0).
const params = new URLSearchParams(location.search);
const ADMIN = (() => {
  try {
    if (params.has('admin')) params.get('admin') === '0' ? localStorage.removeItem('lfb-admin') : localStorage.setItem('lfb-admin', '1');
    return localStorage.getItem('lfb-admin') === '1';
  } catch {
    return params.has('admin') && params.get('admin') !== '0';
  }
})();

// ---------- liens ----------
function youtubeLinks(g) {
  const yt = state.config.youtube ?? {};
  // Un seul bouton : le match complet trouvé par le pipeline, sinon le résumé, sinon la recherche sur la chaîne officielle.
  const v = g.youtube?.url ? g.youtube : g.highlights?.url ? g.highlights : null;
  if (v) return [{ label: v === g.highlights ? 'Résumé' : yt.label ?? 'YouTube', url: v.url, title: v.title }];
  const query = `${g.home.name} - ${g.away.name}`;
  return [{ label: yt.label ?? 'YouTube', url: `${yt.search_url ?? 'https://www.youtube.com/results?search_query='}${encodeURIComponent(query)}`, title: 'Recherche sur la chaîne YouTube officielle' }];
}

// Bouton « Clipper » (mode éditeur) : ouvre l'outil de clipping local avec la vidéo du match, la page FIBA du
// match (play-by-play), le nom et le numéro de la joueuse. Vidéo : le match complet s'il existe, sinon le résumé
// LFB TV ([RECAP]) — « Clipper (résumé) » : seuls les paniers montrés dans le résumé sont retrouvés.
function clipLink(g, l) {
  const clip = state.config.clipping;
  if (!ADMIN || !clip?.url || !l || l.status !== 'played') return null;
  const full = g.youtube?.url && g.youtube.kind === 'full';
  const video = full ? g.youtube.url : g.highlights?.url;
  if (!video) return null;
  const q = new URLSearchParams({
    video,
    pbp: g.links.livestats, // feuille de match FIBA LiveStats (play-by-play lu par l'outil)
    name: state.byId.get(l.player_id)?.name ?? l.name ?? '',
    number: l.jersey ?? '',
    team: l.side === 'home' ? '1' : '2', // FIBA LiveStats : équipe 1 = à domicile
    zones: 'lfb', // habillage TV de la Wonderligue : zones posées et analyse lancée par l'outil
    t: Date.now().toString(36), // adresse unique : Chrome ne ressert jamais une ancienne page de l'outil
  });
  return full
    ? { label: clip.label ?? 'Clipper', url: `${clip.url}?${q}`, title: 'Match complet : ouvrir dans l\'outil de clipping (vidéo, play-by-play, joueuse et zones préremplis, analyse lancée)' }
    : { label: `${clip.label ?? 'Clipper'} (résumé)`, url: `${clip.url}?${q}`, title: `Résumé « ${g.highlights.title ?? 'LFB TV'} » : seuls les paniers montrés dans le résumé seront retrouvés` };
}

// Double-double avec les passes (10 ou plus) : second bouton « Clipper passes », même lien avec
// mode=passes (l'outil monte alors les paniers des coéquipières sur les passes de la joueuse).
function clipLinks(g, l) {
  const c = clipLink(g, l);
  if (!c) return [];
  if ((l.stats?.ast ?? 0) < 10) return [c];
  const u = new URL(c.url);
  u.searchParams.set('mode', 'passes');
  return [c, { label: c.label.replace(/^(\S+)/, '$1 passes'), url: u.toString(), title: `${l.stats.ast} passes décisives : montage des paniers sur ses passes` }];
}

function gameLinks(g, line) {
  const clips = clipLinks(g, line);
  return [
    { label: 'FIBA LiveStats', url: g.links.livestats, title: 'Feuille de match officielle FFBB (box score et play-by-play)' },
    ...(g.links.lfb ? [{ label: 'Fiche LFB', url: g.links.lfb, title: 'Page du match sur basketlfb.com' }] : []),
    ...youtubeLinks(g),
    ...clips,
  ];
}
const linkTag = (l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener"${l.title ? ` title="${esc(l.title)}"` : ''}>${esc(l.label)}</a>`;
// Bouton « Ligne » : la ligne de stats en français, copiée dans le presse-papiers (« 15 points à 4/8 au tir dont 2/2
// à 3 points, 8 rebonds, 3 passes décisives, 2 interceptions et 1 contre en 18 minutes »). Les valeurs nulles sont
// omises (sauf les points) ; les lancers francs ne sont pas cités.
function statLine(s) {
  const n = (x) => Number(x) || 0;
  const pl = (v, one, many) => `${v} ${v > 1 ? many : one}`;
  let head = pl(n(s.pts), 'point', 'points');
  if (n(s.fga)) head += ` à ${n(s.fgm)}/${n(s.fga)} au tir${n(s.tpa) ? ` dont ${n(s.tpm)}/${n(s.tpa)} à 3 points` : ''}`;
  const parts = [head];
  for (const [v, one, many] of [[s.reb, 'rebond', 'rebonds'], [s.ast, 'passe décisive', 'passes décisives'],
    [s.stl, 'interception', 'interceptions'], [s.blk, 'contre', 'contres']]) if (n(v)) parts.push(pl(n(v), one, many));
  const txt = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} et ${parts.at(-1)}` : parts[0];
  const m = Math.round(n(s.min));
  return m ? `${txt} en ${pl(m, 'minute', 'minutes')}` : txt;
}
const lineButton = (line) => (line?.status === 'played' && line.stats
  ? `<button type="button" class="copy-line" data-line="${esc(statLine(line.stats))}" title="Copier : ${esc(statLine(line.stats))}">Ligne</button>` : '');
// Bouton « Moyenne » (profil) : moyennes de la saison en une phrase (« Elle affiche des moyennes de 19,5 points,
// 2,8 rebonds, 3,3 passes décisives, 45,6 % au tir, 33,3 % à 3 points, 1,9 interception et 0 contre en 33 minutes » ;
// minutes arrondies à l'entier)
function avgSentence(a) {
  const d = (v) => (Math.round(v * 10) / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const pl = (v, one, many) => `${d(v)} ${Math.round(v * 10) / 10 >= 2 ? many : one}`;
  const parts = [pl(a.pts, 'point', 'points'), pl(a.reb, 'rebond', 'rebonds'), pl(a.ast, 'passe décisive', 'passes décisives')];
  if (a.fga) parts.push(`${d((a.fgm / a.fga) * 100)} % au tir`);
  if (a.tpa) parts.push(`${d((a.tpm / a.tpa) * 100)} % à 3 points`);
  parts.push(pl(a.stl, 'interception', 'interceptions'), pl(a.blk, 'contre', 'contres'));
  return `Elle affiche des moyennes de ${parts.slice(0, -1).join(', ')} et ${parts.at(-1)} en ${pl(Math.round(a.min), 'minute', 'minutes')}`;
}
const avgButton = (a, label = 'Moyenne') => (a.gp
  ? `<button type="button" class="copy-line" data-line="${esc(avgSentence(a))}" title="Copier : ${esc(avgSentence(a))}">${esc(label)}</button>` : '');
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('.copy-line');
  if (!b) return;
  b.dataset.label ??= b.textContent;
  try {
    await navigator.clipboard.writeText(b.dataset.line);
    b.textContent = 'Copiée ✓';
  } catch {
    // secours (presse-papiers refusé, page dans un cadre…) : copie par une zone de texte temporaire
    const ta = Object.assign(document.createElement('textarea'), { value: b.dataset.line });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    b.textContent = document.execCommand('copy') ? 'Copiée ✓' : 'Copie impossible';
    ta.remove();
  }
  setTimeout(() => { b.textContent = b.dataset.label; }, 1500);
});
const linksHTML = (g, line) => `<div class="links">${gameLinks(g, line).map(linkTag).join('')}${lineButton(line)}</div>`;

// ---------- calculs ----------
function perspective(g, l) {
  const us = l.side === 'home' ? g.home : g.away;
  const them = us === g.home ? g.away : g.home;
  const where = us === g.home ? 'vs' : 'à';
  const res = us.score != null && them.score != null ? (us.score > them.score ? 'V' : us.score < them.score ? 'D' : 'N') : '';
  return { us, them, where, res };
}

// Ligne encadrée : points au moins égaux au seuil de la joueuse (config/site.json → highlight.players,
// sinon highlight.points), ou double-double / triple-double.
function pointsThreshold(playerId) {
  const h = state.config.highlight ?? {};
  return h.players?.[playerId] ?? h.points ?? 15;
}
function isBig(s, playerId) {
  if (!s) return { big: false, tags: [] };
  const tens = ['pts', 'reb', 'ast', 'stl', 'blk'].filter((k) => s[k] >= 10).length;
  const tags = [];
  if (s.pts >= pointsThreshold(playerId)) tags.push(`${s.pts} pts`);
  if (tens >= 3) tags.push('Triple-double');
  else if (tens === 2) tags.push('Double-double');
  return { big: tags.length > 0, tags };
}

// Toutes les lignes d'une joueuse, du plus ancien au plus récent.
function playerLog(id) {
  return state.games
    .filter((g) => g.lines?.[id])
    .map((g) => ({ g, l: g.lines[id] }))
    .sort((a, b) => a.g.tipoff_utc.localeCompare(b.g.tipoff_utc));
}

function averages(id, comp = '') {
  const played = playerLog(id).filter((x) => x.l.status === 'played' && x.l.stats && true);
  const n = played.length;
  const sum = (k) => played.reduce((a, x) => a + (x.l.stats[k] ?? 0), 0);
  const avg = (k) => (n ? sum(k) / n : NaN);
  return {
    gp: n,
    gs: played.filter((x) => x.l.starter).length,
    min: avg('min'), pts: avg('pts'), reb: avg('reb'), oreb: avg('oreb'), dreb: avg('dreb'),
    ast: avg('ast'), stl: avg('stl'), blk: avg('blk'), to: avg('to'), pf: avg('pf'),
    fgm: sum('fgm'), fga: sum('fga'), tpm: sum('tpm'), tpa: sum('tpa'), ftm: sum('ftm'), fta: sum('fta'),
  };
}

// ---------- composants ----------
const statusText = (l) => (l.status === 'dnp' ? 'Sur la feuille de match, n\'a pas joué' : 'Absente de la feuille de match');

function statlineHTML(s) {
  const cell = (k, v, sub = '') => `<div><dt>${k}</dt><dd>${v}${sub ? ` <span>${sub}</span>` : ''}</dd></div>`;
  return `<dl class="statline">
    ${cell('MIN', Math.round(s.min))}
    ${cell('REB', s.reb, `${s.oreb}/${s.dreb}`)}
    ${cell('PD', s.ast)}
    ${cell('INT', s.stl)}
    ${cell('CTR', s.blk)}
    ${cell('BP', s.to)}
    ${cell('FTE', s.pf)}
    ${cell('TIRS', `${s.fgm}-${s.fga}`)}
    ${cell('3 PTS', `${s.tpm}-${s.tpa}`)}
    ${cell('LF', `${s.ftm}-${s.fta}`)}
  </dl>`;
}

function gameMeta(g, l) {
  const { them, where, res, us } = perspective(g, l);
  const score = us.score != null ? `<span class="${res === 'V' ? 'res-w' : 'res-l'}">${res} ${us.score}-${them.score}</span>` : '';
  return `<div class="game-meta">${where} ${esc(teamName(them))} · ${score}<br>${esc(dateFR(g.date))}${kickoff(g) ? ` · ${esc(kickoff(g))}` : ''}<br>Journée ${esc(g.round)}</div>`;
}

function cardHTML(g, l) {
  const p = state.byId.get(l.player_id);
  const s = l.stats;
  const { big, tags } = isBig(s, l.player_id);
  return `<article class="card${big ? ' big' : ''}">
    <div class="card-head">
      <div>
        <h3><a href="#/joueuse/${esc(l.player_id)}">${esc(p?.name ?? l.player_id)}</a></h3>
        <div class="team">${esc(l.team)}</div>
      </div>
      <div class="pts">${s.pts}<small>PTS</small></div>
    </div>
    ${gameMeta(g, l)}
    ${statlineHTML(s)}
    <div class="badges">${tags.map((t) => `<span class="badge accent">${esc(t)}</span>`).join('')}${l.starter ? '<span class="badge">Titulaire</span>' : '<span class="badge">Remplaçante</span>'}${compBadge(g)}${recordBadges(l)}</div>
    ${linksHTML(g, l)}
  </article>`;
}

// ---------- pages ----------

// Journées de championnat (J1 → J22). Un match reporté garde le numéro de sa journée.
const allRounds = () => [...new Set(state.games.map((g) => g.round).filter(Boolean))].sort((a, b) => a - b);
const playedRounds = () => [...new Set(state.games.filter((g) => Object.values(g.lines ?? {}).some((l) => l.status === 'played')).map((g) => g.round))].sort((a, b) => a - b);
const lastRound = () => playedRounds().at(-1) ?? allRounds()[0];
const roundOf = (arg) => Number(String(arg ?? '').replace(/^J/i, '')) || null;
const roundSpan = (games) => {
  const days = [...new Set(games.map((g) => g.date))].sort();
  if (!days.length) return '';
  const f = (d) => dateFR(d, { weekday: 'long', day: 'numeric', month: 'long' });
  return days.length === 1 ? f(days[0]) : `du ${f(days[0])} au ${f(days.at(-1))}`;
};

// Accueil : la dernière journée jouée ; boutons journée précédente / suivante.
function pageHome(arg) {
  const r = roundOf(arg) ?? lastRound();
  const rounds = allRounds();
  const games = state.games.filter((g) => g.round === r);
  const lines = games.flatMap((g) => Object.values(g.lines ?? {}).map((l) => ({ g, l })));
  // lignes encadrées d'abord, puis les autres ; dans chaque groupe, par points
  const played = lines.filter((x) => x.l.status === 'played' && x.l.stats).sort((a, b) =>
    isBig(b.l.stats, b.l.player_id).big - isBig(a.l.stats, a.l.player_id).big || b.l.stats.pts - a.l.stats.pts || b.l.stats.reb - a.l.stats.reb);
  const others = lines.filter((x) => x.l.status !== 'played');
  const i = rounds.indexOf(r);
  const prev = rounds[i - 1];
  const next = rounds[i + 1];
  const done = games.filter((g) => g.played).length;
  const href = (x) => (x === lastRound() ? '#/' : `#/journee/J${x}`);
  return `<h1>Journée ${r}</h1>
    <p class="page-sub">${esc(roundSpan(games))} · ${done}/${games.length} match${games.length > 1 ? 's' : ''} joué${done > 1 ? 's' : ''} · ${played.length} ligne${played.length > 1 ? 's' : ''} de stats</p>
    <div class="day-nav">
      ${prev ? `<a class="btn ghost" href="${href(prev)}">← J${prev}</a>` : ''}
      ${next ? `<a class="btn ghost" href="${href(next)}">J${next} →</a>` : ''}
      <a class="btn ghost" href="#/calendrier/J${r}">Calendrier de la J${r}</a>
    </div>
    <div class="cards">${played.map(({ g, l }) => cardHTML(g, l)).join('') || `<p class="empty">${games.length ? `Aucun match de la J${r} joué pour l'instant${games[0] ? ` (${esc(roundSpan(games))})` : ''}.` : 'Journée inconnue.'}</p>`}</div>
    ${others.length ? `<div class="absents"><h2>N'ont pas joué</h2><ul>${others.map(({ g, l }) => `<li><a href="#/joueuse/${esc(l.player_id)}">${esc(state.byId.get(l.player_id)?.name ?? l.player_id)}</a> (${esc(l.team)}, ${perspective(g, l).where} ${esc(teamName(perspective(g, l).them))}) : ${statusText(l)}</li>`).join('')}</ul></div>` : ''}`;
}

// Retour de la fiche joueuse : vers la page d'où l'on vient (journée, calendrier, tableau), sinon le tableau.
let backTo = '#/tableau';
function backLink() {
  const [, page, arg] = backTo.replace(/^#\/?/, '#/').split('/');
  const label = page === 'journee' && arg ? `Journée ${roundOf(arg)}`
    : page === 'calendrier' ? `Calendrier${arg ? ` de la J${roundOf(arg)}` : ''}`
    : page === 'tableau' ? 'Tableau général'
    : `Journée ${lastRound()}`;
  return `<a href="${esc(backTo || '#/')}">← ${esc(label)}</a>`;
}

function pagePlayer(id) {
  const p = state.byId.get(id);
  if (!p) return `<h1>Joueuse introuvable</h1><p><a href="#/tableau">Retour au tableau</a></p>`;
  const log = playerLog(id);
  const bio = [
    ['Club', p.club], ['Autres clubs cette saison', p.clubs?.filter((c) => c !== p.club).join(', ')],
    ['Numéro', p.number], ['Poste', poste(p.position)],
    ['Naissance', p.dob ? `${dateFR(p.dob, { day: 'numeric', month: 'long', year: 'numeric' })} (${age(p.dob)} ans)` : ''],
  ].filter(([, v]) => v);
  const av = (k, v) => `<div class="avg"><div class="v">${v}</div><div class="k">${k}</div></div>`;
  const block = (a) => `<div class="averages">
      ${av('Matchs (tit.)', `${a.gp} (${a.gs})`)}${av('Points', fmt1(a.pts))}${av('Rebonds', fmt1(a.reb))}
      ${av('Passes', fmt1(a.ast))}${av('Minutes', fmt1(a.min))}${av('Tirs', pct(a.fgm, a.fga))}
      ${av('3 pts', pct(a.tpm, a.tpa))}${av('LF', pct(a.ftm, a.fta))}${av('Interceptions', fmt1(a.stl))}
      ${av('Contres', fmt1(a.blk))}${av('Balles perdues', fmt1(a.to))}${av('Fautes', fmt1(a.pf))}
    </div>`;
  return `<p>${backLink()}</p>
    <div class="who">${p.photo ? `<img class="face big" src="${esc(p.photo)}" alt="" referrerpolicy="no-referrer">` : ''}<h1>${esc(p.name)}</h1></div>
    <dl class="bio">${bio.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${averages(id).gp ? `<p class="links">${avgButton(averages(id))}</p>` : ''}
    <h2>Moyennes de la saison</h2>${block(averages(id))}
    <h2>Points match par match</h2>
    ${log.length ? `<div class="chart-wrap">${pointsChart(log)}</div>` : '<p class="empty">Aucun match pour l\'instant.</p>'}
    <h2>Game log</h2>
    ${log.length ? gameLogTable(log) : '<p class="empty">Aucun match pour l\'instant.</p>'}`;
}

function pointsChart(log) {
  const W = Math.round(Math.min(900, Math.max(300, $main.clientWidth - 58))), H = 200, padL = 28, padB = 26, padT = 12;
  const max = Math.max(10, ...log.map((x) => x.l.stats?.pts ?? 0));
  const top = Math.ceil(max / 10) * 10;
  const n = log.length;
  const step = (W - padL - 8) / n;
  const bw = Math.min(28, step * 0.6);
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const ticks = [0, top / 2, top];
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Points marqués par match">`;
  for (const t of ticks) svg += `<line class="grid" x1="${padL}" x2="${W - 4}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t.toLocaleString('fr-FR')}</text>`;
  log.forEach(({ g, l }, i) => {
    const x = padL + step * i + (step - bw) / 2;
    const v = l.status === 'played' ? l.stats.pts : 0;
    const { them, where } = perspective(g, l);
    const label = `${dateShortFR(g.date)} ${where} ${teamName(them)} : ${l.status === 'played' ? `${v} pts, ${l.stats.reb} reb, ${l.stats.ast} pd` : statusText(l)}`;
    const h = Math.max(0, y(0) - y(v));
    svg += `<rect class="bar-hit" x="${padL + step * i}" y="${padT}" width="${step}" height="${H - padT - padB}" data-tip="${esc(label)}"/>`;
    if (l.status === 'played' && h > 0) {
      const r = Math.min(4, bw / 2, h);
      svg += `<path class="bar" d="M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + bw - r} Q${x + bw},${y(v)} ${x + bw},${y(v) + r} V${y(0)} Z"/>`;
    } else {
      svg += `<rect class="zero" x="${x}" y="${y(0) - 2}" width="${bw}" height="2"/>`;
    }
    if (n <= 12 || i % Math.ceil(n / 12) === 0) svg += `<text class="axis" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(dateShortFR(g.date))}</text>`;
  });
  return svg + '</svg>';
}

function gameLogTable(log) {
  const rows = [...log].reverse().map(({ g, l }) => {
    const { them, where, res, us } = perspective(g, l);
    const s = l.stats;
    const { big } = isBig(s, l.player_id);
    const links = gameLinks(g, l).map(linkTag).join(' · ');
    const stats = s
      ? `<td>${l.starter ? 'oui' : ''}</td><td>${Math.round(s.min)}</td><td class="hl">${s.pts}</td><td>${s.reb} <span class="muted">(${s.oreb}/${s.dreb})</span></td><td>${s.ast}</td><td>${s.stl}</td><td>${s.blk}</td><td>${s.to}</td><td>${s.pf}</td><td>${s.fgm}-${s.fga}</td><td>${s.tpm}-${s.tpa}</td><td>${s.ftm}-${s.fta}</td>`
      : `<td colspan="12" class="l muted">${statusText(l)}</td>`;
    return `<tr class="${big ? 'big' : ''}"><td class="first-col">${esc(dateShortFR(g.date))}</td><td class="l">${compBadge(g)}</td><td class="l">${where} ${esc(teamName(them))}</td><td class="l">${us.score != null ? `${res} ${us.score}-${them.score}` : ''}</td>${stats}<td class="l">${links}${lineButton(l) ? ` · ${lineButton(l)}` : ''}</td></tr>`;
  });
  return `<div class="table-wrap"><table>
    <thead><tr><th class="first-col">Date</th><th class="l">J.</th><th class="l">Adversaire</th><th class="l">Score</th><th>Tit.</th><th>MIN</th><th>PTS</th><th>REB (O/D)</th><th>PD</th><th>INT</th><th>CTR</th><th>BP</th><th>FTE</th><th>TIRS</th><th>3 PTS</th><th>LF</th><th class="l">Liens</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}

// ---------- tableau général ----------
const tableState = { sort: 'pts', dir: -1, club: '', min: '' };
const COLS = [
  ['name', 'Joueuse', 'l'], ['gp', 'MJ'], ['pts', 'PTS'], ['reb', 'REB'], ['ast', 'PD'], ['min', 'MIN'],
  ['stl', 'INT'], ['blk', 'CTR'], ['to', 'BP'], ['fgp', 'Tirs %'], ['tpp', '3 pts %'], ['ftp', 'LF %'],
  ['club', 'Club', 'l'],
];

function tableRows() {
  return state.players.map((p) => {
    const a = averages(p.id);
    return {
      id: p.id, name: p.name, club: p.club,
      gp: a.gp, min: a.min, pts: a.pts, reb: a.reb, ast: a.ast, stl: a.stl, blk: a.blk, to: a.to,
      fgp: a.fga ? a.fgm / a.fga : NaN, tpp: a.tpa ? a.tpm / a.tpa : NaN, ftp: a.fta ? a.ftm / a.fta : NaN,
    };
  });
}

function pageTable() {
  const all = tableRows();
  const opts = (vals, cur) => [...new Set(vals)].filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr')).map((v) => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const { club, min, sort, dir } = tableState;
  const rows = all
    .filter((r) => r.gp && (!club || r.club === club) && (!min || r.min >= Number(min)))
    .sort((a, b) => {
      const x = a[sort], y = b[sort];
      if (typeof x === 'string') return dir * x.localeCompare(y, 'fr');
      const nx = Number.isFinite(x) ? x : -Infinity, ny = Number.isFinite(y) ? y : -Infinity;
      return dir * (nx - ny) || a.name.localeCompare(b.name, 'fr');
    });
  const val = (r, k) => {
    if (['fgp', 'tpp', 'ftp'].includes(k)) return Number.isFinite(r[k]) ? `${(r[k] * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` : '–';
    if (k === 'name') return `<a href="#/joueuse/${esc(r.id)}">${esc(r.name)}</a>`;
    if (typeof r[k] === 'string') return esc(r[k]);
    if (k === 'gp') return r.gp;
    return r.gp ? fmt1(r[k]) : '–';
  };
  return `<h1>Tableau général</h1>
    <p class="page-sub">${rows.length} joueuses · moyennes par match joué</p>
    <div class="filters" role="group" aria-label="Filtres">
      <label>Club<select data-filter="club" class="${club ? 'active' : ''}"><option value="">Tous</option>${opts(all.map((r) => r.club), club)}</select></label>
      <label>Minutes par match<select data-filter="min" class="${min ? 'active' : ''}"><option value="">Toutes</option>${[10, 15, 20, 25].map((m) => `<option value="${m}"${String(m) === min ? ' selected' : ''}>${m} min ou plus</option>`).join('')}</select></label>
      ${club || min ? '<button class="btn ghost" data-reset>Réinitialiser</button>' : ''}
    </div>
    <div class="table-wrap"><table>
      <thead><tr>${COLS.map(([k, label, cls], i) => `<th class="${cls ?? ''}${i === 0 ? ' first-col' : ''}" aria-sort="${k === sort ? (dir < 0 ? 'descending' : 'ascending') : 'none'}"><button data-sort="${k}">${label}</button></th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${COLS.map(([k, , cls], i) => `<td class="${cls ?? ''}${i === 0 ? ' first-col' : ''}">${val(r, k)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

$main.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]');
  if (b) {
    const k = b.dataset.sort;
    tableState.dir = tableState.sort === k ? -tableState.dir : ['name', 'club'].includes(k) ? 1 : -1;
    tableState.sort = k;
    render();
    document.querySelector(`[data-sort="${k}"]`)?.focus();
  }
  if (e.target.closest('[data-reset]')) {
    Object.assign(tableState, { club: '', min: '' });
    render();
  }
});
$main.addEventListener('change', (e) => {
  const f = e.target.dataset?.filter;
  if (f) {
    tableState[f] = e.target.value;
    render();
    document.querySelector(`[data-filter="${f}"]`)?.focus();
  }
  if (e.target.id === 'round-picker' && e.target.value) location.hash = `#/calendrier/J${e.target.value}`;
});

// ---------- calendrier ----------
// Calendrier par journée : tous les matchs de la journée, regroupés par jour. Par défaut, la prochaine journée
// (celle du prochain match à jouer), sinon la dernière.
function pageCalendar(arg) {
  const rounds = allRounds();
  const upcoming = state.games.filter((g) => !g.played && Date.parse(g.tipoff_utc) > Date.now() - 3 * 3600e3)
    .sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc))[0];
  const r = roundOf(arg) ?? upcoming?.round ?? lastRound();
  const games = state.games.filter((g) => g.round === r).sort((a, b) => a.tipoff_utc.localeCompare(b.tipoff_utc));
  const i = rounds.indexOf(r);
  const prev = rounds[i - 1];
  const next = rounds[i + 1];
  const block = (g) => {
    const lines = Object.values(g.lines ?? {}).sort((a, b) => (b.stats?.pts ?? -1) - (a.stats?.pts ?? -1));
    return `<section class="game-block">
      <h3>${esc(teamName(g.home))} ${g.home.score ?? ''} – ${g.away.score ?? ''} ${esc(teamName(g.away))}</h3>
      <div class="game-meta">Journée ${esc(g.round)}${kickoff(g) ? ` · ${esc(kickoff(g))}` : ''}${g.venue ? ` · ${esc(g.venue)}` : ''}</div>
      <ul>${lines.map((l) => {
        const s = l.stats;
        const { big, tags } = isBig(s, l.player_id);
        return `<li><a href="#/joueuse/${esc(l.player_id)}"><strong>${esc(state.byId.get(l.player_id)?.name ?? l.player_id)}</strong></a>
          <span class="muted">${esc(l.team)}</span>
          ${s ? `<span${big ? ' style="color:var(--t6-green);font-weight:700"' : ''}>${s.pts} pts, ${s.reb} reb, ${s.ast} pd · ${Math.round(s.min)} min · ${s.fgm}-${s.fga} tirs</span>${tags.map((t) => `<span class="badge accent">${esc(t)}</span>`).join('')}` : `<span class="muted">${statusText(l)}</span>`}${clipLinks(g, l).map((c) => ` ${linkTag(c)}`).join('')}</li>`;
      }).join('')}</ul>
      ${linksHTML(g)}
    </section>`;
  };
  const days = [...new Set(games.map((g) => g.date))].sort();
  const done = games.filter((g) => g.played).length;
  return `<h1>Calendrier · Journée ${r}</h1>
    <div class="day-nav">
      ${prev ? `<a class="btn ghost" href="#/calendrier/J${prev}" aria-label="Journée précédente">← J${prev}</a>` : ''}
      <label class="filters" style="margin:0"><span class="sr">Journée</span><select id="round-picker" class="active">${rounds.map((x) => `<option value="${x}"${x === r ? ' selected' : ''}>Journée ${x}</option>`).join('')}</select></label>
      ${next ? `<a class="btn ghost" href="#/calendrier/J${next}" aria-label="Journée suivante">J${next} →</a>` : ''}
      ${done ? `<a class="btn ghost" href="${r === lastRound() ? '#/' : `#/journee/J${r}`}">Les stats de la J${r}</a>` : ''}
    </div>
    <p class="page-sub">${esc(roundSpan(games))} · ${games.length} match${games.length > 1 ? 's' : ''}, ${done} joué${done > 1 ? 's' : ''}</p>
    ${days.map((d) => `<h2>${esc(dateFR(d, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>${games.filter((g) => g.date === d).map(block).join('')}`).join('') || '<p class="empty">Aucun match.</p>'}`;
}

// ---------- infobulle du graphique ----------
function showTip(e) {
  const t = e.target.closest?.('[data-tip]');
  if (!t) return hideTip();
  $tip.textContent = t.dataset.tip;
  $tip.hidden = false;
  const r = t.getBoundingClientRect();
  const x = Math.min(window.innerWidth - $tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - $tip.offsetWidth / 2));
  $tip.style.left = `${x}px`;
  $tip.style.top = `${Math.max(8, r.top - $tip.offsetHeight - 8)}px`;
  t.nextElementSibling?.classList?.add('on');
}
function hideTip() {
  $tip.hidden = true;
  document.querySelectorAll('.bar.on').forEach((b) => b.classList.remove('on'));
}
$main.addEventListener('pointerover', (e) => { hideTip(); showTip(e); });
$main.addEventListener('pointerleave', hideTip);
window.addEventListener('scroll', hideTip, { passive: true });

// ---------- routeur ----------
function render() {
  const [, page, arg] = location.hash.replace(/^#\/?/, '#/').split('/');
  let html;
  let nav = 'home';
  if (page === 'joueuse') { html = pagePlayer(decodeURIComponent(arg ?? '')); nav = ''; }
  else if (page === 'tableau') { html = pageTable(); nav = 'tableau'; }
  else if (page === 'calendrier') { html = pageCalendar(arg); nav = 'calendrier'; }
  else if (page === 'semaine') html = pageHome();   // anciennes adresses par semaine
  else if (page === 'journee') html = pageHome(arg);
  else html = pageHome();
  $main.innerHTML = html;
  document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const p = page === 'joueuse' ? state.byId.get(decodeURIComponent(arg ?? '')) : null;
  document.title = `${p ? `${p.name} · ` : ''}La Boulangère Wonderligue`;
}

let lastHash = location.hash;
const scrollOf = {};   // position de lecture de chaque page, retrouvée au retour d'une fiche joueuse
window.addEventListener('hashchange', () => {
  const page = (h) => h.replace(/^#\/?/, '#/').split('/')[1] || '';
  const norm = (h) => (h && h !== '#' ? h : '#/');   // accueil : « », « # » ou « #/ »
  const from = norm(lastHash), to = norm(location.hash);
  scrollOf[from] = window.scrollY;
  if (page(to) === 'joueuse' && page(from) !== 'joueuse') backTo = from;
  render();
  if (page(from) === 'joueuse' && to === backTo && scrollOf[to] != null) window.scrollTo(0, scrollOf[to]);
  else if (to !== from) window.scrollTo(0, 0);
  lastHash = location.hash;
});

async function load() {
  const get = (u) => fetch(u, { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`${u} : ${r.status}`);
    return r.json();
  });
  try {
    const [players, games, config] = await Promise.all([
      get('data/players.json'), get('data/games.json'), get('config/site.json'),
    ]);
    const excluded = new Set(config.excluded_players ?? []);
    state.players = players.filter((p) => p.active !== false && !excluded.has(p.id));
    state.byId = new Map(players.map((p) => [p.id, p]));
    state.games = games.games ?? [];
    state.config = config;
    state.updated = games.updated ?? null;
    if (games.updated) {
      const u = new Date(games.updated);
      document.getElementById('updated').textContent = `Mis à jour le ${updatedText(u)}`;
      $refreshInfo.textContent = `Données du ${updatedText(u)}`;
    }
    render();
  } catch (e) {
    $main.innerHTML = `<p class="empty">Les données n'ont pas pu être chargées (${esc(e.message)}).</p>`;
  }
}

const updatedText = (u) => `${u.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })} à ${timeParis(u)}`;

// ---------- bouton « Actualiser » (réservé à l'éditeur) ----------
// Il ouvre la page GitHub de l'Action (bouton « Run workflow »), puis recharge le site
// tout seul dès que les nouvelles données sont publiées.
const $refresh = document.getElementById('refresh');
const $refreshBtn = document.getElementById('refresh-btn');
const $refreshInfo = document.getElementById('refresh-info');
$refresh.hidden = !ADMIN;

let polling = null;
$refreshBtn.addEventListener('click', async () => {
  const url = state.config.update_workflow_url;
  if (url) window.open(url, '_blank', 'noopener');
  const before = state.updated;
  $refreshBtn.disabled = true;
  $refreshInfo.textContent = url
    ? 'Sur GitHub, cliquer « Run workflow ». Le site se rechargera tout seul (5 à 10 min).'
    : 'Rechargement des données…';
  await load();
  if (!url) {
    $refreshBtn.disabled = false;
    return;
  }
  clearInterval(polling);
  const started = Date.now();
  polling = setInterval(async () => {
    try {
      const r = await fetch('data/games.json', { cache: 'no-cache' }).then((x) => x.json());
      if (r.updated && r.updated !== before) {
        clearInterval(polling);
        await load();
        $refreshInfo.textContent = `Site actualisé : données du ${updatedText(new Date(r.updated))}`;
        $refreshBtn.disabled = false;
      }
    } catch { /* réessai au prochain tour */ }
    if (Date.now() - started > 20 * 60 * 1000) {
      clearInterval(polling);
      $refreshInfo.textContent = 'Pas de nouvelles données après 20 min : vérifier l\'Action sur GitHub.';
      $refreshBtn.disabled = false;
    }
  }, 30000);
});

load();
