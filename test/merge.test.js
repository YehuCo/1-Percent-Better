/* Tests for src/merge.js: nothing anyone logged may be lost when two phones are out of step. */
import { describe, it, expect } from "vitest";
import { mergeDay, mergeMap, same } from "../src/merge.js";

const e = (id, summary = id) => ({id, area: "physical", activity: "gym", summary, createdAt: 1});
const day = (entries, extra = {}) => ({date: "2026-12-07", entries, ...extra});
const ids = d => d.entries.map(x => x.id).sort();

describe("merging a day", () => {
  it("keeps check-offs added on both phones", () => {
    expect(ids(mergeDay(day([e("a")]), day([e("a"), e("mine")]), day([e("a"), e("theirs")])))).toEqual(["a", "mine", "theirs"]);
  });
  it("works for the first check-off of a day, on either side", () => {
    expect(ids(mergeDay(undefined, day([e("mine")]), undefined))).toEqual(["mine"]);
    expect(ids(mergeDay(undefined, day([e("mine")]), day([e("theirs")])))).toEqual(["mine", "theirs"]);
  });
  it("keeps deletions from both phones", () => {
    const base = day([e("a"), e("b"), e("c")]);
    expect(ids(mergeDay(base, day([e("b"), e("c")]), day([e("a"), e("b")])))).toEqual(["b"]);
  });
  it("keeps an edit made here, and one made elsewhere", () => {
    const base = day([e("a", "old"), e("b", "old")]);
    const out = mergeDay(base, day([e("a", "mine"), e("b", "old")]), day([e("a", "old"), e("b", "theirs")]));
    expect(out.entries.map(x => x.summary)).toEqual(["mine", "theirs"]);
  });
  it("doesn't lose an edit to a check-off deleted elsewhere", () => {
    expect(ids(mergeDay(day([e("a", "old")]), day([e("a", "edited")]), day([])))).toEqual(["a"]);
  });
  it("uses the picks changed here, or the server's if they weren't", () => {
    const es = [e("a"), e("b"), e("c")];
    expect(mergeDay(day(es), day(es, {picks: ["a", "c"]}), day(es)).picks).toEqual(["a", "c"]);
    expect(mergeDay(day(es), day([...es, e("d")]), day(es, {picks: ["b", "c"]})).picks).toEqual(["b", "c"]);
  });
  it("gives the same result when applied twice", () => {
    const b = day([e("a")]), m = day([e("a"), e("m")]), once = mergeDay(b, m, day([e("a"), e("t")]));
    expect(same(mergeDay(b, m, once), once)).toBe(true);
  });
});

describe("merging votes, passes and payments", () => {
  it("keeps votes from both phones, and ones taken back", () => {
    const out = mergeMap({cap: {x: 1}, react: {p: "🔥"}}, {cap: {}, react: {p: "🔥", q: "💪"}}, {cap: {x: 1, y: 2}, react: {p: "🔥", r: "👏"}});
    expect(out).toEqual({cap: {y: 2}, react: {p: "🔥", q: "💪", r: "👏"}});
  });
  it("keeps comments written on both phones, once each", () => {
    const b = {cmt: {k: [{text: "1", at: 1}]}}, m = {cmt: {k: [{text: "1", at: 1}, {text: "mine", at: 3}]}}, t = {cmt: {k: [{text: "1", at: 1}, {text: "theirs", at: 2}]}};
    const once = mergeMap(b, m, t);
    expect(once.cmt.k.map(c => c.text)).toEqual(["1", "theirs", "mine"]);
    expect(mergeMap(b, m, once)).toEqual(once);
  });
  it("works when nothing was saved before", () => {
    expect(mergeMap(undefined, {req: {"2026-12-07": {reason: "Sick", at: 1}}}, undefined)).toEqual({req: {"2026-12-07": {reason: "Sick", at: 1}}});
  });
});
