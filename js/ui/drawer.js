// The menu drawer: a panel from the right, under the top bar, with a list of sections.
// It does not block the screen: STOP and the top bar stay tappable. A tap outside the
// drawer closes it (the scrim takes that tap), as do ✕, a swipe right, Back and Escape.
// Sections are the .drawer-item rows; their pages are the .tab-panel elements in .drawer-body.
const $ =(id) => document.getElementById(id);
const body = document.body;
const drawer = $('drawer');
const scrim = $('drawer-scrim');
const title = $('drawer-title');
const menuButton = $('btn-drawer');
const items = [...document.querySelectorAll('.drawer-item')];
const home = title.textContent;

// A drawer on the right (a wide screen, or a phone on its side) leaves room for the widgets and the bar.
// A phone in portrait gets a full-width drawer that covers them.
export const SIDEWAYS = '(orientation: landscape) and (max-height: 500px) and (min-width: 560px) and (max-width: 1000px)';
export const sideLayout = () => matchMedia('(min-width: 820px)').matches || matchMedia(SIDEWAYS).matches;
export const drawerOpen = () => !body.classList.contains('drawer-hidden');

/** Top of the old bottom sheet's peek strip, in portrait. Saved widget places are counted from it. */
export function peekTop() {
  return window.innerHeight - 86 - (parseFloat(getComputedStyle(drawer).paddingBottom) || 0);
}

// The drawer starts under the top bar, so STOP and the readouts are never covered
const topBar = $('top-bar');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--top-bar-h', `${Math.round(topBar.getBoundingClientRect().bottom)}px`);
}).observe(topBar);

// Back closes the drawer instead of leaving the page. Our own close also pops the entry it
// pushed, and the popstate that brings is not a second close.
let popsToIgnore = 0;
export function openDrawer(on = true) {
  if (on === drawerOpen()) return;
  body.classList.toggle('drawer-hidden', !on);
  menuButton.setAttribute('aria-pressed', String(on));
  menuButton.setAttribute('aria-expanded', String(on));
  scrim.hidden = !on;
  if (on) {
    history.pushState({ drawer: true }, '');
  } else if (history.state?.drawer) {
    popsToIgnore++;
    history.back();
  }
}
// Reset reloads the page: a drawer entry left in the history is not ours any more
if (history.state?.drawer) history.replaceState(null, '');
window.addEventListener('popstate', () => {
  if (popsToIgnore) { popsToIgnore--; return; }
  if (drawerOpen()) openDrawer(false);
});

// Back to the list of sections. The G-code editor is full size only while it is shown.
function showList() {
  delete drawer.dataset.section;
  title.textContent = home;
  body.classList.remove('gc-full', 'gc-panel-open');
}

/** Shows one section's page and opens the drawer. Also used by the code that jumps to a section. */
export function showSection(name) {
  const item = items.find((i) => i.dataset.tab === name);
  if (!item) return;
  for (const panel of document.querySelectorAll('.drawer-body > .tab-panel')) {
    panel.classList.toggle('active', panel.id === `tab-${name}`);
  }
  drawer.dataset.section = name;
  title.textContent = item.textContent;
  drawer.querySelector('.drawer-body').scrollTop = 0;
  openDrawer(true);
}

for (const item of items) item.addEventListener('click', () => showSection(item.dataset.tab));
$('drawer-back').addEventListener('click', showList);
$('drawer-close').addEventListener('click', () => openDrawer(false));
scrim.addEventListener('click', () => openDrawer(false));
menuButton.addEventListener('click', () => {
  if (drawerOpen()) return openDrawer(false);
  showList();
  openDrawer(true);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawerOpen() && !document.querySelector('dialog[open]')) openDrawer(false);
});

// Swipe right on the drawer closes it. Text, sliders, the editor and the canvas keep their own gestures.
let swipe = null;
drawer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('input, select, textarea, canvas, .chip-row, #tab-gcode')) return;
  swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
window.addEventListener('pointerup', (e) => {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  const dy = Math.abs(e.clientY - swipe.y);
  swipe = null;
  if (dx > 60 && dy < 40) openDrawer(false);
});
window.addEventListener('pointercancel', () => { swipe = null; });
