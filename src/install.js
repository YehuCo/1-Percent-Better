/* Adding the app to the home screen, and opening it offline. */

const $ = id => document.getElementById(id);
const KEY = "opb.install.later", SKIP = "opb.install.skip";
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
// Links opened inside apps like Instagram can't be added to the home screen.
const inApp = /Instagram|FBAN|FBAV|FB_IAB|Line\/|Snapchat|TikTok|musical_ly|; wv\)/.test(ua);

export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const canInstall = () => !isInstalled() && (isIOS || isAndroid || !!prompt);

// Android and desktop Chrome hand over their own install button.
let prompt = null, justInstalled = false, changed = () => {};
addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; changed(); });
addEventListener("appinstalled", () => { prompt = null; justInstalled = true; $("installSheet").close(); changed(); });

// On a phone, installing is the first screen, before signing in, until you install it or choose the browser.
let skipped = false; try { skipped = !!localStorage.getItem(SKIP); } catch {}
export const installFirst = () => (isIOS || isAndroid) && !isInstalled() && !skipped;
export const skipInstall = () => { skipped = true; try { localStorage.setItem(SKIP, "1"); } catch {} };
export const installState = () => justInstalled ? "done" : prompt ? "button" : "steps";
export const sharesSignIn = !isIOS;      // an iPhone home-screen app starts fresh, without what Safari knows
export const stepsHTML = first => steps(first).map(s => `<li><span>${s}</span></li>`).join("");

const later = () => { try { return Date.now() < +(localStorage.getItem(KEY) || 0); } catch { return false; } };
const snooze = () => { try { localStorage.setItem(KEY, Date.now() + 3*864e5); } catch {} };

export function renderInstall(show){
  const el = $("installCard"); el.hidden = !show || !(isIOS || isAndroid) || isInstalled() || later();
  if (el.hidden || el.firstChild) return;
  el.innerHTML = `<b>Put 1% Better on your home screen</b><p>It opens full-screen, like any other app.</p><div class="row"><button class="btn" id="instGo">Show me how</button><button class="icon-btn" id="instLater">Not now</button></div>`;
  $("instGo").onclick = openInstall;
  $("instLater").onclick = () => { snooze(); el.hidden = true; };
}

const SHARE = `<svg class="inl" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 6.5L12 3l4 3.5M7 10H5.5v11h13V10H17"/></svg>`;
function steps(first){
  if (inApp) return [`Open this page in ${isIOS ? "<b>Safari</b>" : "<b>Chrome</b>"}. Look for that option in this app's menu, usually <b>•••</b> or <b>⋮</b>.`, first ? "Then follow the steps you see there." : "Then tap <b>Show me how</b> again there."];
  if (isIOS) return [`Tap <b>Share</b> ${SHARE}. On newer iPhones it's inside the <b>•••</b> button.`, "Scroll down and tap <b>Add to Home Screen</b>.", "Leave <b>Open as Web App</b> on if you see it, then tap <b>Add</b>.", first ? "Open <b>1% Better</b> from your home screen and sign in there." : "Open <b>1% Better</b> from your home screen and sign in once more. Your group will be there."];
  return ["Tap the <b>⋮</b> menu in your browser.", "Tap <b>Add to home screen</b> or <b>Install app</b>, then confirm.", "Open <b>1% Better</b> from your home screen."];
}
export async function openInstall(){
  if (prompt) { const p = prompt; prompt = null; p.prompt(); await p.userChoice; changed(); return; }
  $("installSteps").innerHTML = stepsHTML(false);
  $("installSheet").showModal();
}

export function initInstall(onChange){
  changed = onChange;
  $("installClose").onclick = () => $("installSheet").close();
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  // Coming back to the app: switch to a newer version if one has been saved, then look for another.
  // Never while you're in the middle of something.
  const running = [...document.querySelectorAll('script[type="module"][src], link[rel="stylesheet"]')].map(el => new URL(el.src || el.href).pathname);
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    const html = await caches.match("/").then(r => r?.text()).catch(() => "");
    if (html && running.some(f => !html.includes(f)) && !document.querySelector("dialog[open]") && !document.activeElement?.matches("input,textarea,select")) { location.reload(); return; }
    navigator.serviceWorker.controller?.postMessage("check");
  });
  navigator.serviceWorker.register("/sw.js").catch(e => console.warn("Offline support is off:", e));
}
