// Parts and files: a picture of the 3D view alone (no panels, top view or guides), shared when the device can.
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { renderer, scene, camera, canvas } from '../scene/renderer.js';

const text = CONFIG.ui.photo;

/** The PNG of the main view. Guides flagged userData.photoHide are hidden only for this render. */
function snapshot() {
  const hidden = [];
  scene.traverse((o) => { if (o.userData.photoHide && o.visible) { o.visible = false; hidden.push(o); } });
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.clear();
  renderer.render(scene, camera);
  // toBlob copies the drawing as it is now, so the guides can come back straight away
  const picture = new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  for (const o of hidden) o.visible = true;
  return picture;
}

async function takePhoto() {
  const blob = await snapshot();
  if (!blob) return events.notify(text.failed);
  const file = new File([blob], text.name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: text.title });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;   // closed the share sheet
    }
  }
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: text.name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  events.notify(text.saved.replace('{name}', text.name));
}

const button = document.getElementById('btn-photo');
button.textContent = text.label;
button.addEventListener('click', () => takePhoto().catch(() => events.notify(text.failed)));
