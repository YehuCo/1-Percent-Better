/* How things move: tabs slide a little, sheets rise from the bottom and can be pulled down to close.
   All of it is off for people who ask their phone for less motion. */

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.32,.72,0,1)";

// dir: 1 comes in from the right, -1 from the left, 0 just fades in.
export function slideIn(el, dir = 0, dist = 22){
  if (calm() || !el.animate) return;
  el.getAnimations().forEach(a => a.cancel());
  el.animate([{opacity: 0, transform: `translateX(${dir*dist}px)`}, {opacity: 1, transform: "none"}], {duration: 220, easing: EASE});
}

/* The keyboard covers the bottom of the screen without telling the page, so fit open sheets into what's left.
   styles.css uses these while the "typing" class is on. */
const vv = window.visualViewport, root = document.documentElement;
function fit(){
  if (vv.scale > 1.05) return;      // zoomed in, not a keyboard
  const typing = root.clientHeight - vv.height > 120;
  root.style.setProperty("--vh", `${Math.round(vv.height)}px`); root.style.setProperty("--vt", `${Math.round(vv.offsetTop)}px`);
  root.classList.toggle("typing", typing);
  if (typing) requestAnimationFrame(showField);
}
// Keep the field being typed in between the top of its sheet and the buttons.
function showField(){
  const f = document.activeElement, box = f?.closest?.(".sheet"); if (!box || f === box) return;
  const r = f.getBoundingClientRect(), top = box.getBoundingClientRect().top + 36, acts = box.querySelector(".sheet-acts");
  const floor = (acts ? acts.getBoundingClientRect().top : box.getBoundingClientRect().bottom) - 12;
  if (r.bottom > floor) box.scrollTop += Math.min(r.bottom - floor, r.top - top); else if (r.top < top) box.scrollTop -= top - r.top;
}
if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
document.addEventListener("focusin", () => { if (root.classList.contains("typing")) requestAnimationFrame(showField); });

// Adds motion to a <dialog> without changing how the rest of the app opens and closes it.
// hold() says when a stray pull or tap outside shouldn't close it, such as when something's typed in.
export function makeSheet(d, {hold = () => false} = {}){
  const box = d.firstElementChild, show = d.showModal.bind(d), shut = d.close.bind(d);
  let out = null, timer = 0, dy = 0;
  // Focus the sheet itself when it opens. Focusing a button inside makes iPhones try to scroll to it mid-rise.
  box.tabIndex = -1; box.setAttribute("autofocus", "");
  const reset = () => { clearTimeout(timer); out?.cancel(); out = null; dy = 0; box.style.transform = ""; d.classList.remove("closing"); };
  const finish = () => { if (d.open) shut(); reset(); };

  d.showModal = () => {
    if (d.open && !out) return;
    reset(); if (!d.open) show();      // styles.css moves it up, so it's never drawn in place first
  };
  d.close = () => {
    if (!d.open || out) return;
    if (calm()) { finish(); return; }
    d.classList.add("closing");
    out = box.animate([{transform: `translateY(${dy}px)`}, {transform: "translateY(100%)"}], {duration: 230, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards"});
    timer = setTimeout(finish, 240);      // a timer, so it still closes if the phone pauses the animation
  };
  d.addEventListener("cancel", e => { if (e.target === d) { e.preventDefault(); d.close(); } });   // Escape, or Android's back
  d.addEventListener("click", e => { if (e.target === d && !hold()) d.close(); });

  // Keep the page behind from scrolling. Locking it with overflow:hidden makes iPhones lay the page out again as the sheet rises.
  d.addEventListener("touchmove", e => {
    const scrolls = [e.target.closest("textarea"), e.target.closest(".sheet")].some(el => el && el.scrollHeight > el.clientHeight + 1);
    if (!scrolls && e.cancelable) e.preventDefault();
  }, {passive: false});

  let from = null, pulling = false;
  box.addEventListener("touchstart", e => {
    pulling = false;
    // Only the top of a sheet that scrolls can start a pull. Anywhere else, an iPhone can take the first
    // pixel of a normal scroll for a pull, and then refuse to scroll at all.
    const scrolls = box.scrollHeight > box.clientHeight + 1, high = e.touches[0].clientY - box.getBoundingClientRect().top < 84;
    from = e.touches.length === 1 && box.scrollTop <= 0 && (high || !scrolls) && !e.target.closest("input,textarea,select") ? {x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp} : null;
  }, {passive: true});
  box.addEventListener("touchmove", e => {
    if (!from || out) return;
    const y = e.touches[0].clientY - from.y, x = Math.abs(e.touches[0].clientX - from.x);
    if (!pulling) {
      if (y < 0 || x > 12 && x > y || hold()) { from = null; return; }
      if (y === 0) return;
      if (e.cancelable) e.preventDefault();
      if (y < 8) return;
      pulling = true;
    }
    if (e.cancelable) e.preventDefault();
    dy = Math.max(0, y); box.style.transform = `translateY(${dy}px)`;
  }, {passive: false});
  const release = e => {
    if (!pulling) { from = null; return; }
    const fast = dy / Math.max(1, e.timeStamp - from.t) > .6; from = null; pulling = false;
    if (e.type === "touchend" && (dy > 120 || fast && dy > 30)) { d.close(); return; }
    box.style.transform = ""; if (!calm()) box.animate([{transform: `translateY(${dy}px)`}, {transform: "none"}], {duration: 240, easing: EASE}); dy = 0;
  };
  box.addEventListener("touchend", release); box.addEventListener("touchcancel", release);
}
