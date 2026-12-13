// Date de naissance des joueuses, lue sur leur fiche basketlfb.com (« <p class="player__infos">28 avril 2000</p> »).
// Fiche trouvée sur la page d'un de ses matchs : lien « /joueur/<numéro>-<slug> » au slug identique au nôtre, ou
// config/site.json → lfb_fiches quand les noms diffèrent (vérifié à la main). Jamais de rapprochement approximatif.
// data/bio.json garde ce qui a été lu : une fiche n'est lue qu'une fois (une fiche sans date est relue après 7 jours).
import fs from 'node:fs';
import { fetchText } from './http.mjs';

const FILE = 'data/bio.json';
const SITE = 'https://basketlfb.com/laboulangerewonderligue/saison-reguliere/joueur';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (LFB-Performances-Tracker)' };
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export function birthDate(html) {
  const m = /<p class="player__infos">\s*(\d{1,2})\s+([a-zéû]+)\s+(\d{4})\s*<\/p>/i.exec(html);
  const mois = m ? MOIS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return mois ? `${m[3]}-${String(mois).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

/** Ajoute p.dob aux joueuses (players) ; games sert à trouver la fiche. Renvoie les erreurs. */
export async function addBirthDates(players, games, fiches = {}) {
  const errors = [];
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  for (const p of players) {
    let b = store[p.id] ?? {};
    if (fiches[p.id] && b.fiche !== fiches[p.id]) b = { fiche: fiches[p.id] };
    if (!b.dob && !(b.read && b.read > weekAgo)) {
      try {
        if (!b.fiche) {
          for (const g of games.filter((g) => g.lines?.[p.id] && g.links?.lfb).reverse()) {
            const html = await fetchText(g.links.lfb, { ttl: 30 * 86400, headers: HEADERS });
            const id = new RegExp(`/joueur/(\\d+)-${p.id}"`).exec(html)?.[1];
            if (id) { b.fiche = `${id}-${p.id}`; break; }
          }
        }
        if (b.fiche) b.dob = birthDate(await fetchText(`${SITE}/${b.fiche}`, { ttl: 0, headers: HEADERS }));
        b.read = today;
      } catch (e) {
        errors.push(`Date de naissance ${p.id} : ${e.message}`);
      }
      store[p.id] = b;
    }
    if (b.dob) p.dob = b.dob;
  }
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');
  return errors;
}
