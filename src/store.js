/* 1% Better storage: signing in, groups, and loading and saving the group's data in Firebase.
   firestore.rules holds the same rules on the server. */

import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink } from "firebase/auth";
import { doc, collection, getDoc, setDoc, onSnapshot, writeBatch, runTransaction, terminate, clearIndexedDbPersistence, waitForPendingWrites } from "firebase/firestore";
import { auth, fs } from "./firebase.js";
import { setRulesState, todayStr, ymd, addDays, blockStart, key3, MAX_GROUP } from "./rules.js";
import { mergeDay, mergeMap, same } from "./merge.js";
import { loadSaved, writeSaved, clearSaved } from "./saved.js";

/* ================= state =================
   Everything below is under groups/<gid>/ in Firestore. Proofs and private text are stored
   apart from the day, and put back into its entries here, so the screens see one list.
   logs/<id>/days/<date>     {date, entries:[...], picks:[id,id]|absent}
   logs/<id>/private/<date>  {date, entries:{<entry id>:{summary, other, detail, minutes}}}  (only you can read it)
   proofs/<id>               {"<who>|<date>|<entry id>":{note, at}}
   members/<id>              {joinedAt, joinDay, spot, code}
   votes/<id>                {cap, pass, react, cmt, nudge, roast}
   passes/<id>               {req:{date:{reason, at}}}
   paid/<id>                 {got:{"block|from|to":true}}   (the receiver marks it)
   settings/current          {name, history:[{cost, mode:"flat"|"per", from, at}]}  (creator only)  */

const blank = () => ({me:"loading", settings:null, members:{}, logs:{}, votes:{}, passes:{}, paid:{}, names:{}});
const clone = x => JSON.parse(JSON.stringify(x));

let mode = "loading", S = blank(), real = S;      // mode: loading | cloud | demo
// What the person needs to do before the app opens: loading | signedout | confirm | name | nogroup | ready
let phase = "loading";
let isOwner = false, inviteCode = "";
const photosOn = false;                           // photo storage isn't set up yet
setRulesState(S);

/* ================= hooks into the page =================
   app.js passes these in, so this file never touches the page itself. */
let ui = {toast(){}, changed(){}};
function connectUI(hooks){ ui = hooks; }

async function guard(p, what){
  try { await p; return true; }
  catch (e) { console.error(e); ui.toast(`Couldn't save ${what}. ${e?.code === "permission-denied" ? "It may be past the deadline." : "Check your connection."}`); return false; }
}

/* ================= signing in ================= */
const EMAIL_KEY = "opb.email", JOIN_KEY = "opb.join";
const ls = {get: k => { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }};
const cleanCode = c => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const savedCode = () => ls.get(JOIN_KEY);
const inviteLink = () => `${location.origin}/?join=${inviteCode}`;

const googleSignIn = () => signInWithPopup(auth, new GoogleAuthProvider());
async function sendLink(email){
  await sendSignInLinkToEmail(auth, email, {url: location.origin + (savedCode() ? `/?join=${savedCode()}` : "/"), handleCodeInApp: true});
  ls.set(EMAIL_KEY, email);
}
async function finishLink(email, link = location.href){
  if (!isSignInWithEmailLink(auth, link)) throw {code: "opb/not-a-link"};
  await signInWithEmailLink(auth, email, link);
  ls.set(EMAIL_KEY, ""); history.replaceState(null, "", "/");
}
async function logOut(){
  // Signing out clears this phone's copy, so anything checked off offline has to reach the server first.
  const limit = Date.now() + 5000;
  while (Object.keys(held).length && Date.now() < limit) await new Promise(r => setTimeout(r, 100));
  if (Object.keys(held).length) throw {code: "opb/unsent"};
  await Promise.race([waitForPendingWrites(fs), new Promise((_, no) => setTimeout(() => no({code: "opb/unsent"}), 5000))]);
  leaving = true; clearTimeout(saveTimer);
  await signOut(auth);
  stopAll();
  // Don't leave the group's data on a shared phone.
  ls.set(HELD_KEY, ""); await saving; await clearSaved();
  try { await terminate(fs); await clearIndexedDbPersistence(fs); } catch {}
  location.replace("/");
}

/* ================= loading ================= */
let account = null, profile, gid, groupOpen = false;   // profile and gid: undefined = still loading, null = none yet
let subs = [], watching = null;      // watching: the group we have live updates for
const noRaw = () => ({days:{}, priv:{}, proofs:{}, own:{}});      // what the server last said; own: your votes, passes and payments
let raw = noRaw();
const gdoc = (...p) => doc(fs, "groups", gid, ...p);
const gcol = (...p) => collection(fs, "groups", gid, ...p);

function stopAll(){
  subs.forEach(u => u()); subs = []; watching = null;
  account = null; profile = gid = undefined; groupOpen = false; isOwner = false; inviteCode = "";
  raw = noRaw(); synced = false; held = {};
  real = blank();
  if (mode !== "demo") { S = real; mode = "loading"; setRulesState(S); }
}

/* ---------- opening from the phone ----------
   The app opens from the copy it saved last time, then signs in and catches up in the background.
   Anything you change before it has caught up is held, combined with what arrives, and then saved.
   Held changes are also written to the phone, in case the app is closed first. */
const HELD_KEY = "opb.held", OWN = ["votes", "passes", "paid"];
let synced = false, held = {}, saveTimer = 0, saving = Promise.resolve(), leaving = false;

const keepHeld = () => ls.set(HELD_KEY, Object.keys(held).length ? JSON.stringify({uid: real.me, gid, held}) : "");
function readHeld(){ try { const h = JSON.parse(ls.get(HELD_KEY)); if (h.uid === real.me && h.gid === gid) held = h.held; } catch {} }
function hold(key, base, mine){ held[key] = {base: held[key] ? held[key].base : clone(base ?? null), mine: clone(mine)}; keepHeld(); }
// The server's version of something, with any held change of yours on top.
function withHeld(key, theirs, merge){
  const h = held[key]; if (!h) return theirs;
  const mine = merge(h.base ?? undefined, h.mine, theirs); held[key] = {base: clone(theirs ?? null), mine: clone(mine)}; keepHeld();
  return mine;
}
function release(){
  if (synced) return; synced = true;
  const going = held; held = {}; const sends = [];
  for (const [key, {base, mine}] of Object.entries(going)) {
    if (same(base ?? undefined, mine)) continue;
    sends.push(key.startsWith("day:") ? sendDay(key.slice(4), mine) : sendOwn(key, mine));
  }
  // Firestore keeps its own copy of unsent changes within moments, so ours can go then.
  Promise.race([Promise.all(sends), new Promise(r => setTimeout(r, 1500))]).then(() => { if (!Object.keys(held).length) ls.set(HELD_KEY, ""); });
}

function saveCopy(){
  clearTimeout(saveTimer);
  if (leaving || phase !== "ready" || !account) return;
  const {settings, members, votes, passes, paid, names} = real;
  saving = writeSaved(clone({v: 1, uid: real.me, email: account.email, gid, profile, isOwner, inviteCode, raw, real: {settings, members, votes, passes, paid, names}}));
}
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveCopy, 1500); };
document.addEventListener("visibilitychange", () => { if (document.hidden) saveCopy(); });

async function openSaved(){
  const c = await loadSaved(); if (!c || c.v !== 1 || !c.gid || !c.profile || !c.real.members[c.uid] || !c.real.settings) return;
  account = {uid: c.uid, email: c.email}; profile = c.profile; gid = c.gid; isOwner = c.isOwner; inviteCode = c.inviteCode; raw = c.raw;
  Object.assign(real, c.real, {me: c.uid, logs: {}});
  readHeld(); groupOpen = true;
  for (const id of new Set([c.uid, ...Object.keys(raw.days)])) rebuild(id);
  for (const k of OWN) if (held[k]) real[k][c.uid] = withHeld(k, raw.own[k], mergeMap);
  settle();
}

function settle(){
  const next = !account ? "signedout" : profile === undefined || gid === undefined ? "loading" : !profile ? "name" : !gid ? "nogroup" : groupOpen ? "ready" : "loading";
  phase = next;
  if (mode !== "demo") mode = phase === "ready" ? "cloud" : "loading";
  ui.changed(); if (phase === "ready") saveSoon();
}
function onErr(e){ console.error(e); ui.toast("Lost connection to the group. Reload to reconnect."); }

async function initStore(){
  const q = new URLSearchParams(location.search);
  if (q.get("join")) ls.set(JOIN_KEY, cleanCode(q.get("join")));
  let fromLink = isSignInWithEmailLink(auth, location.href);
  if (fromLink && ls.get(EMAIL_KEY)) {
    try { await finishLink(ls.get(EMAIL_KEY)); }
    catch (e) { console.error(e); history.replaceState(null, "", "/"); ui.toast("That sign-in link has expired or was already used. Send a new one."); }
    fromLink = false;
  }
  if (!fromLink) await openSaved();
  onAuthStateChanged(auth, user => {
    const again = user && account && user.uid === account.uid && !subs.length;      // already open from the saved copy
    if (!again) { stopAll(); if (!leaving) clearSaved(); }
    // Opened the email link in a different browser than the one that asked for it.
    if (!user && fromLink && isSignInWithEmailLink(auth, location.href)) { phase = "confirm"; ui.changed(); return; }
    account = user;
    if (user && location.search) history.replaceState(null, "", "/");
    if (user) watchAccount(user.uid);
    settle();
  });
}

function watchAccount(uid){
  real.me = uid; real.logs[uid] ||= {};
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  // A missing doc only means "none yet" when the server says so, not when the phone's copy is empty.
  const opts = {includeMetadataChanges: true};
  subs.push(onSnapshot(doc(fs, "users", uid), opts, d => {
    if (!d.exists() && d.metadata.fromCache) return;
    profile = d.exists() ? d.data() : null; if (profile) real.names[uid] = profile.name; settle();
  }, onErr));
  subs.push(onSnapshot(doc(fs, "users", uid, "private", "settings"), opts, d => {
    const g = d.data()?.gid;
    if (!g && d.metadata.fromCache) return;
    if (d.data()?.tz !== tz && !d.metadata.fromCache && !d.metadata.hasPendingWrites) setDoc(d.ref, {tz}, {merge: true}).catch(() => {});
    if (!g) gid = null; else if (g !== watching) { if (g !== gid) { raw = noRaw(); groupOpen = false; } gid = watching = g; watchGroup(uid); }
    settle();
  }, onErr));
}

/* Follows the group live. With nothing saved on the phone, the app opens once all of it has loaded. */
function watchGroup(uid){
  readHeld();
  const fromSaved = groupOpen, waiting = new Set(), behind = new Set([`days:${uid}`, "private", ...OWN]);      // behind: yours that the server hasn't confirmed yet
  const watch = (name, ref, apply) => {
    waiting.add(name); let confirmed = false;
    subs.push(onSnapshot(ref, {includeMetadataChanges: true}, snap => {
      confirmed ||= !snap.metadata.fromCache;
      if (fromSaved && !confirmed) return;      // our saved copy is at least as new as Firestore's, so wait for the server
      apply(snap); waiting.delete(name);
      if (!snap.metadata.fromCache && behind.delete(name) && !behind.size) release();
      if (!groupOpen && !waiting.size && real.members[uid] && real.settings) { groupOpen = true; settle(); }
      else if (groupOpen) { ui.changed(); saveSoon(); }
    }, onErr));
  };

  const perDay = (bucket, id) => snap => { raw[bucket][id] = {}; snap.docs.forEach(d => raw[bucket][id][d.id] = d.data()); rebuild(id); };
  const seen = new Set();
  const watchPerson = id => {
    if (seen.has(id)) return; seen.add(id);
    watch(`days:${id}`, gcol("logs", id, "days"), perDay("days", id));
    if (id !== uid) subs.push(onSnapshot(doc(fs, "users", id), d => { real.names[id] = d.data()?.name || ""; ui.changed(); }, () => {}));
  };
  watchPerson(uid);
  watch("private", gcol("logs", uid, "private"), perDay("priv", uid));
  watch("members", gcol("members"), snap => { real.members = {}; snap.docs.forEach(d => real.members[d.id] = d.data()); Object.keys(real.members).forEach(watchPerson); });
  watch("proofs", gcol("proofs"), snap => { raw.proofs = {}; snap.docs.forEach(d => raw.proofs[d.id] = d.data()); Object.keys(raw.days).forEach(rebuild); });
  for (const k of OWN) watch(k, gcol(k), snap => {
    real[k] = {}; snap.docs.forEach(d => real[k][d.id] = clone(d.data()));
    raw.own[k] = clone(real[k][uid] || {}); if (held[k]) real[k][uid] = clone(withHeld(k, raw.own[k], mergeMap));
  });
  watch("settings", gdoc("settings", "current"), d => { real.settings = d.exists() ? clone(d.data()) : null; });
  watch("group", gdoc(), d => { isOwner = d.data()?.ownerId === uid; inviteCode = d.data()?.inviteCode || ""; });
}
// A day as the server has it, with your private text put back in. Proof is added separately.
function serverDay(id, date){
  const d = raw.days[id]?.[date]; if (!d || !Array.isArray(d.entries)) return undefined;
  const mine = raw.priv[id]?.[date]?.entries || {};
  return clone({...d, entries: d.entries.map(e => ({...e, ...(mine[e.id] || {})}))});
}
function rebuild(id){
  const out = {}, heldDays = id === real.me ? Object.keys(held).filter(k => k.startsWith("day:")).map(k => k.slice(4)) : [];
  for (const date of new Set([...Object.keys(raw.days[id] || {}), ...heldDays])) {
    let d = serverDay(id, date); if (heldDays.includes(date)) d = withHeld(`day:${date}`, d, mergeDay);
    if (!d || !d.entries.length) continue;
    out[date] = clone(d);
    for (const e of out[date].entries) { const proof = raw.proofs[id]?.[key3(id, date, e.id)]; if (proof) e.proof = clone(proof); }
  }
  real.logs[id] = out;
}

/* ================= saving ================= */
const myLogs = () => (S.logs[S.me] ||= {});
const myVotes = () => (S.votes[S.me] ||= {});
const PRIVATE_FIELDS = ["summary", "other", "detail", "minutes", "photo"];

function persistDay(date){
  if (mode !== "cloud") return Promise.resolve(true);
  const d = myLogs()[date], day = clone({...(d || {date}), entries: (d?.entries || []).map(({proof, ...e}) => e)});
  if (!synced) { hold(`day:${date}`, serverDay(S.me, date), day); return Promise.resolve(true); }
  return sendDay(date, day);
}
function sendDay(date, d){
  const b = writeBatch(fs), dayRef = gdoc("logs", real.me, "days", date), privRef = gdoc("logs", real.me, "private", date);
  if (!d.entries.length) { b.delete(dayRef); b.delete(privRef); }
  else {
    const hidden = {};
    const entries = d.entries.map(e => {
      if (!e.priv) return e;
      const pub = {...e}; hidden[e.id] = {};
      for (const f of PRIVATE_FIELDS) if (f in pub) { hidden[e.id][f] = pub[f]; delete pub[f]; }
      return pub;
    });
    b.set(dayRef, clone({...d, entries}));
    if (Object.keys(hidden).length) b.set(privRef, clone({date, entries: hidden})); else b.delete(privRef);
  }
  return guard(b.commit(), "your check-off");
}
async function saveProof(date, entry, proof){
  entry.proof = proof;
  if (mode !== "cloud") return true;
  return guard(setDoc(gdoc("proofs", S.me), {[key3(S.me, date, entry.id)]: clone(proof)}, {merge: true}), "your proof");
}
const LABEL = {votes: "that", passes: "your pass request", paid: "that payment"};
const sendOwn = (coll, data) => guard(setDoc(gdoc(coll, real.me), clone(data)), LABEL[coll]);
function writeOwn(coll, data){
  if (mode !== "cloud") return Promise.resolve(true);
  if (!synced) { hold(coll, raw.own[coll] || {}, data); return Promise.resolve(true); }
  return sendOwn(coll, data);
}
const saveVotes = () => writeOwn("votes", myVotes());
const savePasses = () => writeOwn("passes", S.passes[S.me] || {});
const savePaid = () => writeOwn("paid", S.paid[S.me] || {});

// Photos work in the example group only, until photo storage is set up.
async function uploadPhoto(file){ return file && mode === "demo" ? {id: "demo", url: URL.createObjectURL(file)} : null; }

/* ================= names and groups ================= */
const saveName = name => setDoc(doc(fs, "users", account.uid), {name: name.trim().slice(0, 40)});
const suggestedName = () => (account?.displayName || "").trim().slice(0, 40);
const accountEmail = () => account?.email || "";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 32 characters, with no I, O, 0 or 1 to mix up
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(n => ALPHABET[n % 32]).join("");
const rememberGroup = id => setDoc(doc(fs, "users", account.uid, "private", "settings"), {gid: id}, {merge: true});

async function createGroup({name, cost, mode: how}){
  const uid = account.uid, id = doc(collection(fs, "groups")).id, code = newCode(), today = todayStr();
  const bs = blockStart(new Date());
  // The creator who sets up on a block's first day gets the full block.
  const joinDay = today === ymd(bs) ? ymd(addDays(bs, -1)) : today;
  const settings = {name, history: [{cost, mode: how, from: ymd(bs), at: Date.now()}]};
  const g = (...p) => doc(fs, "groups", id, ...p);
  const b = writeBatch(fs);
  b.set(g(), {name, ownerId: uid, createdAt: Date.now(), inviteCode: code});
  b.set(g("settings", "current"), settings);
  b.set(doc(fs, "invites", code), {gid: id, ...settings});
  b.set(g("spots", "1"), {uid});
  b.set(g("members", uid), {joinedAt: Date.now(), joinDay, spot: "1", code});
  await b.commit();
  await rememberGroup(id);
}
async function findInvite(code){
  const c = cleanCode(code); if (c.length !== 8) return null;
  const d = await getDoc(doc(fs, "invites", c));
  return d.exists() ? {code: c, ...d.data()} : null;
}
// Returns false if the group is full.
async function joinGroup(inv){
  const uid = account.uid, g = (...p) => doc(fs, "groups", inv.gid, ...p);
  const ok = await runTransaction(fs, async tx => {
    const spots = [];
    for (let n = 1; n <= MAX_GROUP; n++) spots.push(await tx.get(g("spots", String(n))));
    if (spots.some(s => s.data()?.uid === uid)) return true;      // already in, for example after a dropped connection
    const open = spots.findIndex(s => !s.exists()); if (open < 0) return false;
    const spot = String(open + 1);
    tx.set(g("spots", spot), {uid});
    tx.set(g("members", uid), {joinedAt: Date.now(), joinDay: todayStr(), spot, code: inv.code});
    return true;
  });
  if (ok) { await rememberGroup(inv.gid); ls.set(JOIN_KEY, ""); }
  return ok;
}
function saveSettings(next){
  if (mode !== "cloud") return Promise.resolve(true);
  const b = writeBatch(fs), s = clone(next);
  b.set(gdoc("settings", "current"), s);
  b.update(gdoc(), {name: s.name});
  b.update(doc(fs, "invites", inviteCode), {name: s.name, history: s.history});
  return guard(b.commit(), "the group settings");
}

/* ================= example group ================= */
function enterDemo(D){ S = D; mode = "demo"; setRulesState(S); }
function exitDemo(){ S = real; mode = phase === "ready" ? "cloud" : "loading"; setRulesState(S); }

export { blank, mode, S, phase, isOwner, inviteCode, photosOn, connectUI, initStore, googleSignIn, sendLink, finishLink, logOut,
  savedCode, inviteLink, accountEmail, saveName, suggestedName, createGroup, findInvite, joinGroup,
  myLogs, myVotes, persistDay, saveProof, saveVotes, savePasses, savePaid, uploadPhoto, saveSettings, enterDemo, exitDemo };
