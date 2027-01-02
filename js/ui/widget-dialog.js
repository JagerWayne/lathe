// One modal for widget settings and for the widget menu.
// build() returns sections: { title, items: [{ label, on, press, close }] }.

const dialog = document.createElement('dialog');
dialog.id = 'widget-dialog';
dialog.innerHTML = '<div class="wd-head"><h2></h2><button class="wd-close">Close</button></div><div class="wd-body"></div>';
document.body.appendChild(dialog);
const title = dialog.querySelector('h2');
const body = dialog.querySelector('.wd-body');
let current = null;

function draw() {
  body.textContent = '';
  for (const section of current()) {
    if (section.title) body.appendChild(document.createElement('h3')).textContent = section.title;
    if (section.slider) {
      drawSlider(section.slider, section.title);
      continue;
    }
    const row = body.appendChild(document.createElement('div'));
    row.className = section.list ? 'wd-list' : 'wd-row';
    for (const item of section.items) {
      const b = row.appendChild(document.createElement('button'));
      b.textContent = item.label;
      if (item.on !== undefined) b.setAttribute('aria-pressed', item.on);
      b.addEventListener('click', () => {
        item.press();
        if (item.close) dialog.close();
        else draw();
      });
    }
  }
}

function drawSlider({ input, value, unit = '%', ...attrs }, label) {
  const row = body.appendChild(document.createElement('div'));
  row.className = 'wd-slider';
  const range = row.appendChild(document.createElement('input'));
  Object.assign(range, { type: 'range', ...attrs, value });
  range.setAttribute('aria-label', label);
  const out = row.appendChild(document.createElement('b'));
  out.textContent = `${value}${unit}`;
  // No redraw here: that would drop the slider from under the finger
  range.addEventListener('input', () => {
    out.textContent = `${range.value}${unit}`;
    input(Number(range.value));
  });
}

// The finger that opened the dialog by holding must not press anything in it
let armed = false;
dialog.addEventListener('pointerdown', () => { armed = true; }, true);
dialog.addEventListener('click', (e) => {
  if (!armed && e.detail) {       // e.detail is 0 for keyboard clicks, which still work
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);

export function openDialog(heading, build) {
  if (!dialog.open) armed = false;
  title.textContent = heading;
  current = build;
  draw();
  if (!dialog.open) dialog.showModal();
}

dialog.querySelector('.wd-close').addEventListener('click', () => dialog.close());
// A tap outside closes; the finger that opened the dialog by holding does not
let downOutside = false;
dialog.addEventListener('pointerdown', (e) => { downOutside = e.target === dialog; });
dialog.addEventListener('click', (e) => { if (downOutside && e.target === dialog) dialog.close(); });
// Machine shortcuts stay quiet behind the dialog, except E-stop
dialog.addEventListener('keydown', (e) => { if (e.code !== 'Space') e.stopPropagation(); });

// Nor may its late mousedown move the size slider
dialog.addEventListener('mousedown', (e) => {
  if (!armed) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
