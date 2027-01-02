// The "Program" widget setup: run buttons, override levers and readouts.
import { createWidget, createButton, createLever, setText, setProgramMode } from './widgets.js';
import { GCODE } from '../project/program-files.js';

const BUSY = ['running', 'hold'];
const press = (id) => () => document.getElementById(id).click();

export function addProgramWidgets(exec, { active, readout }) {
  const button = (id, target, label, view) => createButton(id, {
    target: `#${target}`,
    view: () => ({ label, ...view(exec.status()) })
  });
  button('w-gc-start', 'gc-start', 'Cycle', (s) => ({ text: 'START', lit: s.state === 'running' }));
  button('w-gc-hold', 'gc-hold', 'Feed', (s) => ({ text: 'HOLD', lit: s.state === 'hold' }));
  button('w-gc-reset', 'gc-reset', 'Program', () => ({ text: 'RESET' }));
  for (const [id, target, label, option] of [
    ['w-gc-single', 'gc-single', 'Single', 'singleBlock'],
    ['w-gc-ostop', 'gc-ostop', 'Opt stop', 'optionalStop'],
    ['w-gc-dry', 'gc-dry', 'Dry run', 'dryRun']
  ]) {
    button(id, target, label, (s) => ({ text: s.options?.[option] ? 'ON' : 'OFF', lit: s.options?.[option] }));
  }

  for (const [id, name, label] of [['w-gc-feed', 'feed', 'Feed %'], ['w-gc-spindle', 'spindle', 'Spin %']]) {
    const { min, max, step } = GCODE.overrides[name];
    const lever = createLever(id, {
      settings: () => [{ title: `${label} override`, items: [{ label: '100 %', press: () => exec.setOverride(name, 100), close: true }] }]
    });
    lever.drag = lever.tap = (e) => exec.setOverride(name, Math.round((min + lever.at(e) * (max - min)) / step) * step);
    lever.refresh = () => {
      const value = exec.status().overrides?.[name] ?? 100;
      setText(lever.label, label);
      lever.show((value - min) / (max - min), String(value));
    };
  }

  const box = (id, cols) => {
    const widget = createWidget(id, 'gc-readout', { cols, rows: 0.5 });
    const text = widget.box.appendChild(document.createElement('div'));
    return { widget, text };
  };
  const pos = box('w-gc-pos', 0.75);
  pos.widget.refresh = () => {
    const work = exec.status().position?.work;
    const n = (v) => (Number.isFinite(v) ? v.toFixed(2) : '–');
    setText(pos.widget.label, 'Position');
    setText(pos.text, `X ${n(work?.x)}\nZ ${n(work?.z)}`);
  };
  const block = box('w-gc-block', 1.25);
  block.widget.refresh = () => {
    const { current, next } = readout();
    setText(block.widget.label, 'Block');
    setText(block.text, `${current}\n${next}`);
  };

  // Program widgets show in the run view and while a program runs, not merely while the editor is open
  setProgramMode(() => document.body.classList.contains('gc-runview') || BUSY.includes(exec.status().state));
}
