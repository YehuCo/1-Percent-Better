/* 1% Better storage: signing in, groups, and loading and saving the group's data in Firebase.
   firestore.rules holds the same rules on the server. */

import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink } from "firebase/auth";
import { doc, collection, getDoc, setDoc, onSnapshot, writeBatch, runTransaction, terminate, clearIndexedDbPersistence, waitForPendingWrites } from "firebase/firestore";
import { auth, fs } from "./firebase.js";
import { setRulesState, todayStr, ymd, addDays, blockStart, key3, MAX_GROUP } from "./rules.js";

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
  await Promise.race([waitForPendingWrites(fs), new Promise((_, no) => setTimeout(() => no({code: "opb/unsent"}), 5000))]);
  await signOut(auth);
  stopAll();
  // Don't leave the group's data on a shared phone.
  try { await terminate(fs); await clearIndexedDbPersistence(fs); } catch {}
  location.replace("/");
}

/* ================= loading ================= */
let account = null, profile, gid, groupOpen = false;   // profile and gid: undefined = still loading, null = none yet
let subs = [];
let raw = {days:{}, priv:{}, proofs:{}};
const gdoc = (...p) => doc(fs, "groups", gid, ...p);
const gcol = (...p) => collection(fs, "groups", gid, ...p);

function stopAll(){
  subs.forEach(u => u()); subs = [];
  account = null; profile = gid = undefined; groupOpen = false; isOwner = false; inviteCode = "";
  raw = {days:{}, priv:{}, proofs:{}};
  real = blank();
  if (mode !== "demo") { S = real; mode = "loading"; setRulesState(S); }
}
function settle(){
  const next = !account ? "signedout" : profile === undefined || gid === undefined ? "loading" : !profile ? "name" : !gid ? "nogroup" : groupOpen ? "ready" : "loading";
  phase = next;
  if (mode !== "demo") mode = phase === "ready" ? "cloud" : "loading";
  ui.changed();
}
function onErr(e){ console.error(e); ui.toast("Lost connection to the group. Reload to reconnect."); }

async function initStore(){
  const q = new URLSearchParams(location.search);
  if (q.get("join")) ls.set(JOIN_KEY, cleanCode(q.get("join")));
  let fromLink = isSignInWithEmailLink(auth, location.href);
  if (!fromLink && q.get("join")) history.replaceState(null, "", "/");
  if (fromLink && ls.get(EMAIL_KEY)) {
    try { await finishLink(ls.get(EMAIL_KEY)); }
    catch (e) { console.error(e); history.replaceState(null, "", "/"); ui.toast("That sign-in link has expired or was already used. Send a new one."); }
    fromLink = false;
  }
  onAuthStateChanged(auth, user => {
    stopAll();
    // Opened the email link in a different browser than the one that asked for it.
    if (!user && fromLink && isSignInWithEmailLink(auth, location.href)) { phase = "confirm"; ui.changed(); return; }
    account = user;
    if (user) watchAccount(user.uid);
    settle();
  });
}

function watchAccount(uid){
  real.me = uid; real.logs[uid] = {};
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
    if (!g) gid = null; else if (g !== gid) { gid = g; watchGroup(uid); }
    settle();
  }, onErr));
}

/* Opens the group once everything of yours has loaded. Saving writes a whole day (or your whole
   list of votes) at a time, so opening before that could overwrite what's already there. */
function watchGroup(uid){
  const waiting = {loaded: new Set(), synced: new Set()};
  let late = false;
  const tryOpen = () => {
    if (groupOpen) return;
    if (waiting.synced.size && !late) return;
    if (waiting.loaded.size || !real.members[uid] || !real.settings) return;
    groupOpen = true; settle();
  };
  const watch = (name, ref, apply) => {
    waiting.loaded.add(name); waiting.synced.add(name);
    subs.push(onSnapshot(ref, {includeMetadataChanges: true}, snap => {
      apply(snap);
      waiting.loaded.delete(name); if (!snap.metadata.fromCache) waiting.synced.delete(name);
      tryOpen(); if (groupOpen) ui.changed();
    }, onErr));
  };
  // With no connection, fall back to what this phone already has.
  const timer = setTimeout(() => { late = true; tryOpen(); }, navigator.onLine ? 5000 : 300);
  subs.push(() => clearTimeout(timer));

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
  for (const k of ["votes", "passes", "paid"]) watch(k, gcol(k), snap => { real[k] = {}; snap.docs.forEach(d => real[k][d.id] = clone(d.data())); });
  watch("settings", gdoc("settings", "current"), d => { real.settings = d.exists() ? clone(d.data()) : null; });
  watch("group", gdoc(), d => { isOwner = d.data()?.ownerId === uid; inviteCode = d.data()?.inviteCode || ""; });
}
function rebuild(id){
  const out = {};
  for (const [date, d] of Object.entries(raw.days[id] || {})) {
    if (!Array.isArray(d.entries)) continue;
    const mine = raw.priv[id]?.[date]?.entries || {};
    out[date] = clone(d);
    out[date].entries = out[date].entries.map(e => { const proof = raw.proofs[id]?.[key3(id, date, e.id)]; return clone({...e, ...(mine[e.id] || {}), ...(proof ? {proof} : {})}); });
  }
  real.logs[id] = out;
}

/* ================= saving ================= */
const myLogs = () => (S.logs[S.me] ||= {});
const myVotes = () => (S.votes[S.me] ||= {});
const PRIVATE_FIELDS = ["summary", "other", "detail", "minutes", "photo"];

async function persistDay(date){
  if (mode !== "cloud") return true;
  const d = myLogs()[date]; const b = writeBatch(fs);
  const dayRef = gdoc("logs", S.me, "days", date), privRef = gdoc("logs", S.me, "private", date);
  if (!d || !d.entries.length) { b.delete(dayRef); b.delete(privRef); }
  else {
    const hidden = {};
    const entries = d.entries.map(({proof, ...e}) => {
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
const writeOwn = (coll, data, what) => mode === "cloud" ? guard(setDoc(gdoc(coll, S.me), clone(data)), what) : Promise.resolve(true);
const saveVotes = () => writeOwn("votes", myVotes(), "that");
const savePasses = () => writeOwn("passes", S.passes[S.me] || {}, "your pass request");
const savePaid = () => writeOwn("paid", S.paid[S.me] || {}, "that payment");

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
