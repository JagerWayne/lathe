// A question with named answers. Escape is ignored: the app waits for a button.
import { blankUntouched } from '../workpiece/profile.js';

const dialog = document.getElementById('ask-dialog');
const heading = document.getElementById('ask-title');
const message = document.getElementById('ask-text');
const answerRow = document.getElementById('ask-buttons');
dialog.addEventListener('cancel', (e) => e.preventDefault());

/** Shows the question. Resolves with the value of the button pressed; null if a question is already open. */
export function ask(title, text, answers) {
  if (dialog.open) return Promise.resolve(null);
  heading.textContent = title;
  message.textContent = text;
  answerRow.replaceChildren(...answers.map((a, i) => {
    const button = document.createElement('button');
    button.className = a.primary ? 'btn primary' : 'btn';
    button.textContent = a.label;
    button.addEventListener('click', () => dialog.close(String(i)));
    return button;
  }));
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const picked = /^\d+$/.test(dialog.returnValue) ? answers[Number(dialog.returnValue)] : undefined;   // '' is no answer
      resolve(picked?.value ?? null);
    }, { once: true });
    dialog.returnValue = '';   // an answer left from the last question must not answer this one
    dialog.showModal();
  });
}

/** Before the blank is replaced: asks first when a part has been cut. Resolves true to go ahead. */
export async function confirmCutAway() {
  if (blankUntouched()) return true;
  const answer = await ask('Throw away the cut part?',
    'This part has been cut. Replacing the blank loses it, and its undo steps.', [
      { label: 'Keep the part', value: false, primary: true },
      { label: 'Throw it away', value: true }
    ]);
  return answer === true;
}
