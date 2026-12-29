// Bottom sheet drag/snap gestures and tab switching.

const sheet = document.getElementById('bottom-sheet');
const handleArea = document.getElementById('sheet-handle-area');
const snapClasses = ['snap-peek', 'snap-half', 'snap-full'];
let currentSnap = 0;

function setSheetSnap(idx) {
  currentSnap = Math.max(0, Math.min(2, idx));
  sheet.classList.remove(...snapClasses);
  sheet.classList.add(snapClasses[currentSnap]);
}

let dragStartY = 0;
let dragMoved = false;
handleArea.addEventListener('pointerdown', (e) => {
  dragStartY = e.clientY;
  dragMoved = false;
  handleArea.setPointerCapture(e.pointerId);
});
handleArea.addEventListener('pointermove', (e) => {
  if (!handleArea.hasPointerCapture(e.pointerId)) return;
  if (Math.abs(e.clientY - dragStartY) > 14) dragMoved = true;
});
handleArea.addEventListener('pointerup', (e) => {
  if (!handleArea.hasPointerCapture(e.pointerId)) return;
  handleArea.releasePointerCapture(e.pointerId);
  const dy = e.clientY - dragStartY;
  if (!dragMoved) {
    setSheetSnap((currentSnap + 1) % 3);
  } else if (dy < -30) {
    setSheetSnap(currentSnap + 1);
  } else if (dy > 30) {
    setSheetSnap(currentSnap - 1);
  }
});

// Tab switching (auto-opens sheet to Half if collapsed)
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    if (currentSnap === 0) setSheetSnap(1);
  });
});
