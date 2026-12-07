/* Combines a change made on this phone with changes that arrived from the server meanwhile.
   base   = what the phone had when the change was made
   mine   = the phone's version after the change
   theirs = what the server has now
   Whatever this phone changed wins; everything else comes from the server. Merging twice gives the same result. */

const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
export const same = (a, b) => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => same(a[k], b[k]));
};

// Votes, passes and payments: nested maps, with lists (comments, roasts) that are only ever added to.
export function mergeMap(base = {}, mine = {}, theirs = {}){
  const out = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const b = base[k], m = mine[k], t = theirs[k];
    let v;
    if (same(m, b)) v = t;
    else if (Array.isArray(m)) v = [...(t || []), ...m.filter(x => !(b || []).some(y => same(x, y)) && !(t || []).some(y => same(x, y)))];
    else if (isObj(m) && (isObj(t) || t === undefined)) v = mergeMap(isObj(b) ? b : {}, m, t || {});
    else v = m;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// One day of check-offs. Returns a day with no entries when nothing is left.
export function mergeDay(base, mine, theirs){
  const by = d => new Map((d?.entries || []).map(e => [e.id, e])), B = by(base), M = by(mine), T = by(theirs), entries = [];
  for (const [id, t] of T) {
    if (M.has(id)) entries.push(same(M.get(id), B.get(id)) ? t : M.get(id));
    else if (!B.has(id)) entries.push(t);                                          // added elsewhere; otherwise deleted here
  }
  for (const [id, m] of M) if (!T.has(id) && !same(m, B.get(id))) entries.push(m);   // added or edited here; otherwise deleted elsewhere
  const out = {date: (mine || theirs || base).date, entries};
  const picks = same(mine?.picks, base?.picks) ? theirs?.picks : mine?.picks; if (picks) out.picks = picks;
  if (theirs?.locked || mine?.locked) out.locked = true;
  return out;
}
