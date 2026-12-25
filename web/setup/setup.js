// The setup window. The Rust side (native/src/bin/setup.rs) does the work and reports each step.
import { SUPPORTED } from '../../core/models.js';
import { html, render, useEffect, useRef, useState } from 'htm/preact/standalone';
import '../theme.css';
import './setup.css';
import { ICON, LOGO } from '../brand.js';
import { Board3D } from './board3d.js';

const host = window.chrome?.webview;
const tell = m => host?.postMessage(typeof m === 'string' ? m : JSON.stringify(m));
const wait = ms => new Promise(r => setTimeout(r, ms));
const board = new Board3D(document.getElementById('board'));
const size = n => `${(n / 1048576).toFixed(1)} MB`;
let S = { stage: 'loading' };
let redraw = () => {};
const set = p => { S = { ...S, ...p }; redraw(); };

/** The work itself takes a blink. Each step stays long enough to be read. */
const steps = [];
let playing = false;
async function play() {
  if (playing) return;
  playing = true;
  while (steps.length) {
    const m = steps.shift();
    if (m.failed) { board.show('failed', 'front'); set({ stage: 'failed', error: m.failed }); break; }
    if (m.done) { board.wanted = 1; await wait(S.mode === 'remove' ? 900 : 650); if (S.mode !== 'remove') board.show('tick', 'top'); set({ stage: 'done' }); break; }
    board.wanted = (m.step + 0.8) / m.of;
    set({ text: m.text, part: m.step / m.of });
    await wait(480);
  }
  steps.length = 0;
  playing = false;
}
function begin() {
  board.fill = board.wanted = 0;
  board.show(S.mode === 'remove' ? 'leave' : 'progress', 'front');
  set({ stage: 'busy', text: '', part: 0 });
  tell(S.mode === 'remove' ? { do: 'remove', profiles: S.profiles } : { do: 'install', app: S.app, autostart: S.autostart, desktop: S.desktop, dir: S.dir });
}
function choose(app) { board.effects(app); set({ app }); }

const Check = ({ id, title, children }) => html`<label class="check"><input type="checkbox" checked=${S[id]} onChange=${e => set({ [id]: e.target.checked })} /><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.500 10.500l3.500 3.500 7.500-8" pathLength="1" /></svg><span><b>${title}</b>${children && html`<small>${children}</small>`}</span></label>`;
const Kind = ({ app, title, tag, children }) => html`<label class="kind"><input type="radio" name="kind" checked=${S.app === app} onChange=${() => choose(app)} /><i /><span><b>${title}${tag && html` <em>${tag}</em>`}</b><small>${children}</small></span></label>`;
function Options() {
  const update = S.mode === 'update';
  const same = S.from === S.version;
  return html`<section class="options">
    <header><img class="logo" src=${LOGO} alt="mewtility" /><h1>${update ? 'Update mewtility' : 'Set up mewtility'}</h1>
      <p>${update ? (same ? `You already have version ${S.version}. You can reinstall it or change your choices below.` : `This replaces version ${S.from} with ${S.version}. Your profiles stay as they are.`) : `Change how your keyboard feels, lights up and types. For now it only works with the ${SUPPORTED.join(' and the ')}.`}</p></header>
    <div role="radiogroup" aria-label="What to install"><${Kind} app=${true} title="Desktop app" tag="Recommended">Every feature, including Rappy Snappy, the gamepad and a profile for each program. Updates itself.<//>
      <${Kind} app=${false} title="Web driver only">A page you open in Edge or Chrome. Nothing runs in the background, so animated lighting stops when you close it.<//></div>
    <div class="checks"><div class=${'fold ' + (S.app ? '' : 'shut')} inert=${!S.app || undefined}><div><${Check} id="autostart" title="Start my lighting when I sign in">Runs without a window, and closes itself if none of your saved profiles need it.<//></div></div>
      <${Check} id="desktop" title="Add a desktop shortcut" /></div>
    <div class="folder"><span title=${S.dir}>${S.dir}</span><button type="button" class="btn small" onClick=${() => tell({ do: 'folder', dir: S.dir })}>Change folder</button></div>
    <footer><button type="button" class="btn primary" onClick=${begin}>${update ? (same ? 'Reinstall' : 'Update') : 'Install'}</button><span>${size(S.app ? S.size.app : S.size.web)}. You don't need administrator rights.</span></footer></section>`;
}
const Remove = () => html`<section class="options"><header><img class="logo" src=${LOGO} alt="mewtility" /><h1>Remove mewtility?</h1><p>Your keyboard keeps everything you saved to it.</p></header>
  <div class="checks"><${Check} id="profiles" title="Also delete my profiles and backups">Leave this unticked if you might install mewtility again.<//></div>
  <footer><button type="button" class="btn red" onClick=${begin}>Remove</button><button type="button" class="btn" onClick=${() => tell('close')}>Keep mewtility</button></footer></section>`;
const Busy = () => html`<section class="below"><h1>${S.mode === 'remove' ? 'Removing mewtility' : S.mode === 'update' ? 'Updating mewtility' : 'Installing mewtility'}</h1>
  <p class="step" key=${S.text} role="progressbar" aria-valuenow=${Math.round(S.part * 100)} aria-valuetext=${S.text}>${S.text || '\u00a0'}</p></section>`;
function Done() {
  const ref = useRef();
  useEffect(() => ref.current.focus({ preventScroll: true }), []);
  if (S.mode === 'remove') return html`<section class="below"><h1>mewtility has been removed</h1><p>${S.profiles ? 'Your profiles and backups were deleted too.' : 'Your profiles and backups are still on this PC, in %LOCALAPPDATA%\\mewtility.'}</p><footer><button type="button" class="btn primary" ref=${ref} onClick=${() => tell('close')}>Close</button></footer></section>`;
  return html`<section class="below"><h1>${S.app ? (S.mode === 'update' ? 'mewtility is up to date' : 'mewtility is installed') : 'The web driver is installed'}</h1>
    <p>${S.app ? (S.autostart ? 'Your lighting starts when you sign in. To change that, open Settings and go to Background Service.' : 'Your lighting starts when you open mewtility. To start it when you sign in, open Settings and go to Background Service.') : 'Open it from the Start menu. The first time, click Choose keyboard and select yours in the list.'}</p>
    <p>Close your keyboard's original software before you open it. Only one program can use the keyboard at a time.</p>
    <footer><button type="button" class="btn primary" ref=${ref} onClick=${() => tell({ do: 'open' })}>${S.app ? 'Open mewtility' : 'Open the web driver'}</button><button type="button" class="btn" onClick=${() => tell('close')}>Close</button></footer></section>`;
}
const Failed = () => html`<section class="below"><h1>${S.mode === 'remove' ? "mewtility wasn't removed" : "mewtility wasn't installed"}</h1><p role="alert">${S.error}</p>
  <footer><button type="button" class="btn primary" onClick=${() => { board.show('effects', 'side'); set({ stage: 'options' }); }}>Go back</button><button type="button" class="btn" onClick=${() => tell('close')}>Close</button></footer></section>`;
const Bar = () => html`<header class="titlebar"><img src=${ICON} alt="" /><b>${S.mode === 'remove' ? 'Remove mewtility' : 'mewtility setup'}</b><div>${[['min', 'Minimise', 'M.5 5.5h10'], ['close', 'Close', 'M1 1l9 9M10 1l-9 9']].map(([id, name, d]) => html`<button type="button" tabindex="-1" class=${id} aria-label=${name} title=${name} onClick=${() => tell(id)}><svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d=${d} fill="none" stroke="currentColor" /></svg></button>`)}</div></header>`;
function App() {
  const [, n] = useState(0);
  redraw = () => n(v => v + 1);
  const Stage = { options: S.mode === 'remove' ? Remove : Options, busy: Busy, done: Done, failed: Failed }[S.stage];
  return html`<${Bar} />${Stage && html`<${Stage} key=${S.stage} />`}`;
}
host?.addEventListener('message', ({ data: m }) => {
  if (m.info) { document.title = m.info.mode === 'remove' ? 'Remove mewtility' : 'mewtility setup'; board.effects(m.info.app); set({ ...m.info, profiles: false, stage: 'options' }); }
  if (m.folder) set({ dir: m.folder });
  if (m.closing) tell('bye');
  if ('step' in m || m.done || m.failed) { steps.push(m); play(); }
});
window.setupState = () => S;
render(html`<${App} />`, document.getElementById('app'));
tell({ do: 'start' });
