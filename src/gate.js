/* The screens before the app opens: sign in, pick a name, then create or join a group. */

import { MAX_GROUP, blockStart, addDays, costFor, costText, fmtShort, setRulesState } from "./rules.js";
import { S, phase, googleSignIn, sendLink, finishLink, logOut, savedCode, accountEmail, saveName, suggestedName, createGroup, findInvite, joinGroup } from "./store.js";

import { slideIn } from "./motion.js";
import { isInstalled, installFirst, skipInstall, installState, sharesSignIn, stepsHTML, openInstall } from "./install.js";

const $ = id => document.getElementById(id);
let shown = "", sentTo = "", invite = null, tab = "", deps = {};

const ERRORS = {
  "auth/popup-closed-by-user": "", "auth/cancelled-popup-request": "",
  "auth/popup-blocked": "Your browser blocked the Google window. Allow pop-ups, or use the email link.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/quota-exceeded": "Too many sign-in emails were sent today. Use Google, or try again tomorrow.",
  "auth/operation-not-allowed": "This way of signing in isn't turned on yet.",
  "auth/invalid-action-code": "That link has expired or was already used. Send a new one.",
  "opb/unsent": "Connect to the internet, then sign out.",
  "opb/not-a-link": "That isn't the sign-in link. Copy the whole link from the email.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
};
function fail(e){
  const code = e?.code; if (!(code in ERRORS)) console.error(e);
  const el = $("gateErr"); if (el) el.textContent = code in ERRORS ? ERRORS[code] : "Something went wrong. Check your connection and try again.";
}
// Runs a button's action once, showing it's busy, and puts the button back if it fails.
async function busy(btn, label, fn){
  const was = btn.textContent; btn.disabled = true; btn.textContent = label; if ($("gateErr")) $("gateErr").textContent = "";
  try { await fn(); } catch (e) { fail(e); }
  if (btn.isConnected) { btn.disabled = false; btn.textContent = was; }
}
const on = (id, fn) => { const el = $(id); if (el) el.onclick = () => fn(el); };
const onForm = (id, fn) => { const f = $(id); if (f) f.onsubmit = e => { e.preventDefault(); fn(f.querySelector("[type=submit]")); }; };
const err = `<p class="gate-err" id="gateErr" role="alert"></p>`;

function stakesOf(inv){
  // costFor reads the current group, so point it at the invite's stakes for a moment.
  setRulesState({...S, settings: inv});
  const bs = blockStart(new Date()), next = addDays(bs, 14);
  const now = costText(costFor(bs)), later = costText(costFor(next));
  setRulesState(S);
  return now === later ? now : `${now}, then ${later} from ${fmtShort(next)}`;
}

const SCREENS = {
  install: () => {
    const st = installState(), code = savedCode();
    if (st === "done") return `<h2>You're all set</h2><p class="gate-sub">Open <b>1% Better</b> from your home screen and sign in there. It can take a moment to appear.</p><button class="icon-btn" id="gSkip">Continue in the browser instead</button>`;
    return `<h2>${code ? "You're invited" : "Welcome"}. First, add the app</h2><p class="gate-sub">1% Better lives on your home screen, like any other app. It takes about 20 seconds.</p>
      ${code && !sharesSignIn ? `<div class="invite gate-code"><div><span class="help">You'll need this code after you sign in</span><b class="num">${deps.esc(code)}</b></div><button class="btn ghost" id="gCopy">Copy</button></div>` : ""}
      ${st === "button" ? `<button class="btn gate-wide" id="gInstall">Add to home screen</button>` : `<ol class="steps">${stepsHTML(true)}</ol>`}
      <p class="gate-have"><b>Already added it?</b> Open 1% Better from your home screen.</p>
      <button class="icon-btn" id="gSkip">Continue in the browser instead</button>`;
  },
  loading: () => `<p class="gate-sub">Loading…</p>`,
  signedout: () => sentTo ? `<h2>Check your email</h2><p class="gate-sub">We sent a sign-in link to <b>${deps.esc(sentTo)}</b>. ${isInstalled() ? "Press and hold the link, copy it, and paste it here. Tapping it would sign in your browser instead of this app." : "Open it on this phone."} It can land in spam.</p>
    ${isInstalled() ? `<form id="gPaste"><div class="field"><label for="gLink">Sign-in link</label><input id="gLink" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="Paste the link"></div><button class="btn gate-wide" type="submit">Sign in</button></form>` : ""}${err}<button class="btn ghost" id="gBack">Use a different way</button>`
    : `<h2>${savedCode() ? "You're invited" : "Get 1% better every day"}</h2>
    <p class="gate-sub">${savedCode() ? "Sign in to see the group and its stakes." : `Up to ${MAX_GROUP} friends, five categories, and real stakes.`}</p>
    <button class="btn gate-wide" id="gGoogle">Continue with Google</button>
    <div class="gate-or">or</div>
    <form id="gEmail"><div class="field"><label for="gAddr">Email</label><input id="gAddr" type="email" autocomplete="email" required placeholder="you@example.com"></div><button class="btn ghost gate-wide" type="submit">Email me a sign-in link</button></form>${err}
    <button class="icon-btn" id="gDemo">See an example group first</button>`,
  confirm: () => `<h2>Confirm your email</h2><p class="gate-sub">Enter the address this sign-in link was sent to.</p>
    <form id="gConfirm"><div class="field"><label for="gAddr">Email</label><input id="gAddr" type="email" autocomplete="email" required></div><button class="btn gate-wide" type="submit">Sign in</button></form>${err}`,
  name: () => `<h2>What should friends call you?</h2>
    <form id="gName"><div class="field"><label for="gNm">Name</label><input id="gNm" maxlength="40" autocomplete="name" required value="${deps.esc(suggestedName())}"></div><button class="btn gate-wide" type="submit">Continue</button></form>${err}`,
  nogroup: () => {
    const head = `<div class="seg gate-seg"><button type="button" id="gTabJoin" style="--c:var(--accent)" aria-pressed="${tab === "join"}">Join a group</button><button type="button" id="gTabNew" style="--c:var(--accent)" aria-pressed="${tab === "new"}">Create a group</button></div>`;
    const foot = `${err}<p class="gate-foot">Signed in as ${deps.esc(accountEmail())} <button class="icon-btn" id="gOut">Sign out</button></p>`;
    if (tab === "new") return `${head}<p class="gate-sub">Up to ${MAX_GROUP} friends. Everyone sees these stakes before they join.</p>${deps.settingsForm({name: "", cost: 10, mode: "flat"}, "Create group")}${foot}`;
    if (invite) return `${head}<div class="card"><h3>${deps.esc(invite.name)}</h3><div class="stakes"><span>Miss a week: get clowned</span><span>Miss two weeks: ${deps.esc(stakesOf(invite))}</span></div>
      <p>Your first goal is one check-off for each day left in these two weeks, starting tomorrow. Miss it and you pay. You can collect from others from your first full two weeks.</p></div>
      <button class="btn gate-wide" id="gJoin" style="margin-top:14px">Join the group</button><button class="icon-btn" id="gOther">Use a different code</button>${foot}`;
    return `${head}<form id="gCode"><div class="field"><label for="gCd">Invite code</label><input id="gCd" class="num" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="12" required value="${deps.esc(savedCode())}" placeholder="8 letters and numbers"></div><button class="btn gate-wide" type="submit">Find group</button></form>${foot}`;
  },
};

function wire(){
  on("gInstall", openInstall);
  on("gSkip", () => { skipInstall(); renderGate(deps); });
  on("gCopy", async b => { try { await navigator.clipboard.writeText(savedCode()); b.textContent = "Copied"; } catch { deps.toast("Write the code down instead."); } });
  on("gGoogle", b => busy(b, "Opening Google…", googleSignIn));
  onForm("gEmail", b => busy(b, "Sending…", async () => { const a = $("gAddr").value.trim(); await sendLink(a); sentTo = a; draw(); }));
  onForm("gPaste", b => busy(b, "Signing in…", () => finishLink(sentTo, $("gLink").value.trim())));
  on("gBack", () => { sentTo = ""; draw(); });
  on("gDemo", () => deps.startDemo());
  onForm("gConfirm", b => busy(b, "Signing in…", () => finishLink($("gAddr").value.trim())));
  onForm("gName", b => busy(b, "Saving…", async () => { const n = $("gNm").value.trim(); if (n) await saveName(n); }));
  on("gOut", b => busy(b, "Signing out…", logOut));
  on("gTabJoin", () => { tab = "join"; draw(); });
  on("gTabNew", () => { tab = "new"; draw(); });
  on("gOther", () => { invite = null; draw(); });
  onForm("gCode", b => busy(b, "Looking…", async () => {
    invite = await findInvite($("gCd").value);
    if (invite) draw(); else $("gateErr").textContent = "No group has that code. Check it with whoever invited you.";
  }));
  on("gJoin", b => busy(b, "Joining…", async () => { if (!(await joinGroup(invite))) $("gateErr").textContent = "This group is full."; else deps.toast("You're in."); }));
  if (phase === "nogroup" && tab === "new") on("saveSettings", b => busy(b, "Creating…", async () => {
    await createGroup({name: $("sName").value.trim().slice(0, 40) || "Our group", cost: Math.max(0, +$("sCost").value || 0), mode: $("sMode").value});
    deps.toast("Group created. Share the invite from the Group tab.");
  }));
}
const screen = () => phase === "signedout" && installFirst() ? "install" : phase;
const step = () => screen() === "install" ? `install:${installState()}` : phase;
function draw(){ const was = shown; shown = step(); $("gate").innerHTML = SCREENS[screen()](); wire(); scrollTo(0, 0); slideIn($("gate"), was && was !== "loading" ? 1 : 0); }

// Only redraws when the step changes, so nothing you're typing is lost.
export function renderGate(d){
  deps = d;
  if (shown === step()) return;
  if (phase === "nogroup") { tab = "join"; invite = null; }
  if (phase !== "signedout") sentTo = "";
  draw();
  // Arrived from an invite link: look it up straight away.
  if (phase === "nogroup" && savedCode()) $("gCode").requestSubmit();
}
export function closeGate(){ if (shown) { shown = ""; $("gate").innerHTML = ""; } }
