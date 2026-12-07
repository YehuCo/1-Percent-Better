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
    from = e.touches.length === 1 && box.scrollTop <= 0 && !e.target.closest("input,textarea,select") ? {x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp} : null;
  }, {passive: true});
  box.addEventListener("touchmove", e => {
    if (!from || out) return;
    const y = e.touches[0].clientY - from.y, x = Math.abs(e.touches[0].clientX - from.x);
    if (!pulling) {
      if (y < 0 || x > 12 && x > y || hold()) { from = null; return; }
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
