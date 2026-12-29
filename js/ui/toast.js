// Short informational messages.
const el = document.getElementById('info-toast');
let timer = 0;

export function notify(text) {
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('show'), 2600);
}
