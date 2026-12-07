/* The settings page: your name, the group, how the app looks, how it works, and signing out. */

import { MAX_GROUP, ymd, addDays, blockStart, costFor, costText, fmtShort, memberIds } from "./rules.js";
import { mode, S, isOwner, inviteCode, accountEmail, saveName, saveSettings, logOut } from "./store.js";
import { canInstall, openInstall } from "./install.js";

const $ = id => document.getElementById(id);

/* ---------- light and dark ---------- */
const THEME_KEY = "opb.theme";      // index.html reads this too, before the page first draws
const getTheme = () => { try { return localStorage.getItem(THEME_KEY) || "auto"; } catch { return "auto"; } };
function setTheme(t){
  try { t === "auto" ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, t); } catch {}
  window.applyTheme(t);
}

const HOW = [
  ["Every week", "Check off all 5 categories, and 2 of them twice. Weeks end Sunday night. Miss it and you get clowned until you hit the next one."],
  ["Every two weeks", "Check off any 4 categories 3 times and the 5th twice. Double up on different categories each week to get there. Miss it and you pay the people who hit it."],
  ["2 a day", "Log as much as you like, but only 2 a day count. You pick which. You have until the end of the next day, or Sunday night if that's sooner."],
  ["Cap", "Don't believe a check-off? If 2 people call cap, its owner has 24 hours to add proof or it doesn't count. In a group of 2, it takes 1. Prayer, silence and self-reflection can't be capped."],
  ["Passes", "Sick or traveling? Ask for a pass for one day. The group has 24 hours to vote, and a yes takes 1 check-off off your goals."],
  ["Joining partway", "Your first goal is one check-off for each day left in the two weeks, starting the day after you join. You can owe money, but you can't collect until your first full two weeks."],
];

export function openSettings({esc, toast, settingsForm, shareInvite, stopDemo, refresh}){
  const demo = mode === "demo", bs = blockStart(new Date()), nextStart = addDays(bs, 14);
  const now = costFor(bs), next = costFor(nextStart), changing = now.cost !== next.cost || now.mode !== next.mode;
  const full = memberIds().length >= MAX_GROUP;
  $("setBody").innerHTML = `<div class="ds-head"><h2 id="setTitle">Settings</h2><button class="ds-nav" id="setClose" aria-label="Close">×</button></div>
    ${demo ? "" : `<section><h3 class="cs-sub">You</h3>
      <form class="inline-form" id="setName"><div class="field"><label for="setNm">Name your friends see</label><input id="setNm" maxlength="40" required autocomplete="name" value="${esc(S.names[S.me] || "")}"></div><button class="btn" type="submit">Save</button></form></section>`}
    <section><h3 class="cs-sub">${esc(S.settings.name)}</h3>
      <div class="set-row"><span>Miss two weeks</span><b>${esc(costText(now))}</b></div>
      ${changing ? `<div class="set-row"><span>From ${esc(fmtShort(nextStart))}</span><b>${esc(costText(next))}</b></div>` : ""}
      ${demo ? "" : full ? `<div class="set-row"><span>Members</span><b>Full, ${MAX_GROUP} of ${MAX_GROUP}</b></div>` : `<div class="set-row"><span>Invite code</span><b class="num">${esc(inviteCode)}</b></div><button class="btn ghost gate-wide" id="setShare">Share invite</button>`}
      ${isOwner || demo ? `<details class="set-more"><summary>Change name or stakes</summary><p class="help">New stakes start ${esc(fmtShort(nextStart))}, with the next two weeks, and show in the feed.</p>${settingsForm({name: S.settings.name, cost: next.cost, mode: next.mode}, "Save")}</details>` : `<p class="help">Only the person who created the group can change its stakes.</p>`}</section>
    <section><h3 class="cs-sub">Appearance</h3><div class="seg" id="setTheme">${[["auto", "Match phone"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button type="button" style="--c:var(--accent)" data-t="${v}" aria-pressed="${getTheme() === v}">${l}</button>`).join("")}</div></section>
    <section><h3 class="cs-sub">Help</h3>
      <details class="set-more"><summary>How it works</summary><dl class="how">${HOW.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join("")}</dl></details>
      ${canInstall() ? `<button class="btn ghost gate-wide" id="setInst">Add to home screen</button>` : ""}</section>
    <section>${demo ? `<button class="btn ghost gate-wide" id="setExit">Exit the example</button>` : `<p class="help set-mail">Signed in as ${esc(accountEmail())}</p><button class="btn ghost gate-wide danger" id="setOut">Sign out</button>`}</section>`;

  const on = (id, fn) => { const el = $(id); if (el) el.onclick = () => fn(el); };
  on("setClose", () => $("setSheet").close());
  on("setShare", shareInvite);
  on("setInst", () => { $("setSheet").close(); openInstall(); });
  on("setExit", () => { $("setSheet").close(); stopDemo(); });
  on("setOut", async b => {
    b.disabled = true; b.textContent = "Signing out…";
    try { await logOut(); }
    catch (e) { console.error(e); b.disabled = false; b.textContent = "Sign out"; toast(e.code === "opb/unsent" ? "Some changes haven't sent yet. Connect to the internet, then sign out." : "Couldn't sign out. Try again."); }
  });
  $("setTheme").querySelectorAll("button").forEach(b => b.onclick = () => { setTheme(b.dataset.t); $("setTheme").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); refresh(); });
  const nf = $("setName"); if (nf) nf.onsubmit = async e => {
    e.preventDefault(); const n = $("setNm").value.trim(), b = nf.querySelector("button"); if (!n) return;
    b.disabled = true;
    try { await saveName(n); toast("Name saved"); } catch { toast("Couldn't save your name. Check your connection."); }
    b.disabled = false;
  };
  on("saveSettings", async b => {
    const cost = Math.max(0, +$("sCost").value || 0), how = $("sMode").value, name = $("sName").value.trim().slice(0, 40) || "Our group";
    const same = cost === next.cost && how === next.mode;      // only the name changed, so don't announce new stakes
    const history = same ? S.settings.history : [...S.settings.history.filter(h => h.from !== ymd(nextStart)), {cost, mode: how, from: ymd(nextStart), at: Date.now()}];
    const updated = {name, history};
    b.disabled = true;
    if (await saveSettings(updated)) { S.settings = updated; toast(same ? "Saved" : `Saved. Starts ${fmtShort(nextStart)}.`); refresh(); $("setSheet").close(); }
    b.disabled = false;
  });
  if (!$("setSheet").open) $("setSheet").showModal();
  $("setBody").scrollTop = 0;
}
$("setSheet").addEventListener("click", e => { if (e.target === $("setSheet")) $("setSheet").close(); });
