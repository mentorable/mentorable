// The Pick step's rules, with no imports, so they can be checked with plain
// Node: who is on the list, who may be ticked (the server checks the same
// limits: match.py, service._picks), and how people fall into places.

const str = (v) => (typeof v === "string" ? v.trim() : "");

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

// Sites that write about other people's organizations. Two people found on
// one of these do not work at one place, so they are grouped by the
// organization's name instead (the well-known part of facts._OTHERS_SITES).
const OTHERS_SITES = new Set([
  "linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "wikipedia.org", "medium.com",
  "substack.com", "yelp.com", "crunchbase.com", "guidestar.org", "candid.org", "charitynavigator.org", "eventbrite.com",
  "meetup.com", "patch.com", "nytimes.com", "washingtonpost.com", "wsj.com", "usatoday.com", "latimes.com", "cnn.com",
  "foxnews.com", "nbcnews.com", "cbsnews.com", "npr.org", "apnews.com", "reuters.com", "bloomberg.com", "forbes.com",
  "businessinsider.com", "theguardian.com", "bbc.com", "yahoo.com", "msn.com", "prnewswire.com", "businesswire.com",
  "eurekalert.org", "phys.org", "sciencedaily.com", "tampabay.com",
]);

// ── People ───────────────────────────────────────────────────────────────────

/** The department a candidate counts toward: the server's own key, or, on a
 *  list from before it sent one, the whole organization (match._department). */
function departmentOf(c, index) {
  if (str(c.unit_key)) return str(c.unit_key);
  const site = str(c.org_domain).toLowerCase() || hostOf(c.source_url);
  return site ? `${site}|${str(c.unit).toLowerCase()}` : `one:${index}`;
}

/** The candidates as the list draws them, worked out once per find. Someone
 *  Beaker has since found to be out of reach (their own page said so while a
 *  batch ran) is no longer on it. */
export function peopleOf(find) {
  const list = Array.isArray(find?.candidates) ? find.candidates : [];
  return list.map((c, i) => ({ c, i }))
    .filter(({ c }) => c && typeof c === "object" && c.reach !== "out_of_reach")
    .map(({ c, i }) => {
      const index = Number.isInteger(c.index) ? c.index : i;
      const org = str(c.organization);
      return {
        c, index, org, unit: str(c.unit), isOrg: c.kind === "org", dept: departmentOf(c, index),
        heading: str(c.name) || org || hostOf(c.source_url) || "This organization",
        // Found on a site about other people's organizations (see OTHERS_SITES).
        shared: OTHERS_SITES.has(str(c.org_domain).toLowerCase() || hostOf(c.source_url)),
      };
    });
}

/** The indexes this find already has a draft for (from find.cards). */
export function draftedOf(find) {
  const out = new Set();
  const cards = find?.cards && typeof find.cards === "object" ? find.cards : {};
  for (const [k, v] of Object.entries(cards)) {
    if (v && (v.status === "drafted" || v.contact_id)) out.add(Number(k));
  }
  return out;
}

/** How many people each department has, over the picks and the drafts. */
export function countDepartments(people, ticked, drafted) {
  const out = new Map();
  for (const p of people) {
    if (ticked.has(p.index) || drafted.has(p.index)) out.set(p.dept, (out.get(p.dept) || 0) + 1);
  }
  return out;
}

/** `start` plus everyone in `order` (indexes) who still fits: not drafted,
 *  no department over its cap, no more than `limit` picks. */
export function fill(people, order, { start = [], drafted, limit, perDepartment }) {
  const byIndex = new Map(people.map((p) => [p.index, p]));
  const out = new Set();
  const per = countDepartments(people, out, drafted);
  for (const index of [...start, ...order]) {
    const p = byIndex.get(index);
    if (!p || out.has(index) || drafted.has(index)) continue;
    if (out.size >= limit) break;
    const n = per.get(p.dept) || 0;
    if (n >= perDepartment) continue;
    per.set(p.dept, n + 1);
    out.add(index);
  }
  return out;
}

// ── Places ───────────────────────────────────────────────────────────────────

const SMALL = new Set(["the", "of", "and", "for", "at", "in", "a", "an", "inc", "llc", "co", "ltd"]);
const wordsOf = (name) => str(name).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'\u2019.]/g, "")
  .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !SMALL.has(w));

/** Whether two spellings name one organization: the same words, or one is
 *  the other's initials ("USF", "University of South Florida"). */
export function sameOrg(a, b) {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  const initials = (words, other) => words.length > 1 && other.length === 1 && words.map((w) => w[0]).join("") === other[0];
  return initials(x, y) || initials(y, x);
}

function placeKey(p) {
  const site = str(p.c.org_domain).toLowerCase();
  if (site && !p.shared) return `site:${site}`;
  const name = wordsOf(p.org).join(" ");
  return name ? `org:${name}` : `one:${p.index}`;
}

/** The name most of its people are listed under; a tie goes to the first. */
function nameOf(people) {
  const n = new Map();
  for (const p of people) if (p.org) n.set(p.org, (n.get(p.org) || 0) + 1);
  return [...n].reduce((best, next) => (next[1] > best[1] ? next : best), ["", 0])[0] || people[0].heading;
}

/**
 * The places in the list's own order, each where its first person stands:
 * [{ key, at, name, people, groups }]. `groups` are its departments in the
 * same order, [{ key, unit, people }]. `unit` is "" for people whose page
 * named no department.
 */
export function placesOf(people) {
  const byKey = new Map();
  for (const p of people) {
    const key = placeKey(p);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(p);
  }
  return [...byKey].map(([key, mine], at) => {
    const groups = new Map();
    for (const p of mine) {
      if (!groups.has(p.dept)) groups.set(p.dept, { key: p.dept, unit: p.unit, people: [] });
      groups.get(p.dept).people.push(p);
    }
    return { key, at, name: nameOf(mine), people: mine, groups: [...groups.values()] };
  });
}

/** A place's tick: how many of its people are picked (`on`) and drafted, and
 *  `state`, "all" (everyone its departments have room for), "some", "none",
 *  or "shut" (nobody picked and no room in any of its departments). */
export function placeState(place, { ticked, drafted, per, perDepartment }) {
  const on = place.people.filter((p) => ticked.has(p.index)).length;
  const done = place.people.filter((p) => drafted.has(p.index)).length;
  const room = place.people.some((p) => !ticked.has(p.index) && !drafted.has(p.index) && (per.get(p.dept) || 0) < perDepartment);
  return { on, drafted: done, state: on ? (room ? "some" : "all") : room ? "none" : "shut" };
}

/** Cuts a list into at most `k` runs of near equal height, keeping its order:
 *  where each run starts. The columns then read straight down, one after the
 *  other, in the same order as the page's markup. */
export function splitColumns(heights, k) {
  const n = heights.length;
  if (k <= 1 || n <= 1) return [0];
  const sum = [0];
  for (const h of heights) sum.push(sum[sum.length - 1] + h);
  const cols = Math.min(k, n);
  // best[c][i]: the least sum of squared column heights for the first i items in c columns.
  const best = Array.from({ length: cols + 1 }, () => new Array(n + 1).fill(Infinity));
  const cut = Array.from({ length: cols + 1 }, () => new Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let c = 1; c <= cols; c += 1) {
    for (let i = c; i <= n; i += 1) {
      for (let j = c - 1; j < i; j += 1) {
        const cost = best[c - 1][j] + (sum[i] - sum[j]) ** 2;
        if (cost < best[c][i]) { best[c][i] = cost; cut[c][i] = j; }
      }
    }
  }
  const starts = [];
  for (let c = cols, i = n; c > 0; c -= 1) { i = cut[c][i]; starts.unshift(i); }
  return starts;
}
