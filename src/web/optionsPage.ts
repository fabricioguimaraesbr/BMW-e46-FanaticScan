// Car options (Coding): simple one-choice changes per module, PA Soft style. Pick the module in the tabs at the top,
// see what it holds now and change it with a click. Today: the instrument cluster (consumption unit, distance unit,
// clock, outside temperature, language, chimes). Lights (LCM) and body (ZKE) come next.
// Writes follow the same rules as the gauge curve (clusterEeprom.ts): backup first, compare, only the option bytes and
// the coding checksum, read back.

import { Backup, ClusterEeprom, CodingError, backupFileName, clusterKind, hasDs2Link } from '../core/coding/clusterEeprom';
import { ClusterOption, CodingLayout, LayoutCheck, applyOptions, currentValue, hex2, hex3, layoutFor, rawText, writableBytes } from '../core/coding/clusterOptions';
import { NATIVE_NO_WRITE, confirmWrite, noWrite, saveBackupFile, sharedCluster } from './codingPage';
import type { PageCtx } from './ctx';
import { h } from './dom';

type Tab = 'cluster' | 'lights' | 'body';

const O = {
  tab: 'cluster' as Tab,
  eeprom: null as ClusterEeprom | null,
  owner: null as unknown,
  busy: '',
  saved: false,
  check: null as LayoutCheck | null,
  draft: {} as Record<string, string>,
  msg: null as { kind: 'ok' | 'err' | 'warn' | 'info'; text: string; restart?: boolean } | null,
};

export function resetOptions() {
  Object.assign(O, { eeprom: null, owner: null, busy: '', saved: false, check: null, draft: {}, msg: null });
}

function cluster(ctx: PageCtx) {
  const m = ctx.found().find((x) => x.def.address === 0x80);
  return m?.scan ? { m, kind: clusterKind(m.scan.variant, m.scan.ident) } : null;
}

const progress = (t: string) => { const el = document.querySelector('#op-progress'); if (el) el.textContent = t; };

function prove(c: NonNullable<ReturnType<typeof cluster>>, b: Backup) {
  O.check = layoutFor(c.kind!, c.m.scan!.ident, b.image);
  O.draft = {};
}

async function readCluster(ctx: PageCtx) {
  const s = ctx.session();
  const c = cluster(ctx);
  if (!hasDs2Link(s) || !c?.kind) return;
  ctx.stopLive();
  O.eeprom = new ClusterEeprom(s, c.kind);
  O.owner = s;
  O.busy = 'read';
  O.msg = null;
  O.saved = false;
  ctx.setBusy('coding');
  ctx.rerender();
  try {
    const b = await O.eeprom.readAll((done, total) => progress(`Reading the cluster… ${Math.round((done / total) * 100)}%`), c.m.scan!.ident);
    ctx.log('info', `Cluster EEPROM read for Car options: ${b.image.length} bytes (${c.kind.toUpperCase()}, coding index ${c.m.scan!.ident.ID_COD_INDEX ?? '?'})`);
    saveBackupFile(b);
    O.saved = true;
    prove(c, b);
    O.msg = O.check?.ok
      ? { kind: 'ok', text: 'Read. The backup file of the whole cluster memory is in your downloads: keep it, it is the way back.' }
      : { kind: 'warn', text: `Read and saved the backup, but nothing can be changed on this cluster: ${O.check && !O.check.ok ? O.check.reason : ''}` };
    if (O.check && !O.check.ok) ctx.log('fault', `Car options: ${O.check.reason}`);
  } catch (e) {
    O.eeprom = null;
    O.msg = { kind: 'err', text: `Could not read the cluster: ${(e as Error).message}. Ignition in position 2, cable in K-line mode with pins 7 and 8 joined.` };
  }
  O.busy = '';
  ctx.setBusy('');
  ctx.rerender();
}

function describe(layout: CodingLayout, img: Uint8Array, draft: Record<string, string>) {
  return Object.entries(draft).map(([id, v]) => {
    const o = layout.options.find((x) => x.id === id)!;
    return `${o.label}: ${currentValue(img, o)?.label ?? rawText(img, o)} → ${o.values.find((x) => x.id === v)!.label}`;
  });
}

async function write(ctx: PageCtx, draft: Record<string, string>, title: string) {
  if (noWrite()) {
    O.msg = { kind: 'warn', text: NATIVE_NO_WRITE };
    ctx.rerender();
    return;
  }
  const e = O.eeprom;
  const b = e?.lastBackup;
  if (!e || !b || !O.check?.ok || !Object.keys(draft).length) return;
  const layout = O.check.layout;
  const target = applyOptions(b.image, layout, draft);
  const bytes = [...writableBytes(layout)].filter((i) => target[i] !== b.image[i]).sort((x, y) => x - y);
  const ok = await confirmWrite(title, [
    ...describe(layout, b.image, draft),
    `Cluster ${e.kind.toUpperCase()}, bytes ${bytes.map(hex3).join(', ')} only (${bytes.map((i) => `${hex2(b.image[i])}→${hex2(target[i])}`).join(', ')}); byte ${hex3(layout.checksum.at)} is the coding checksum.`,
    'Each word is written, read back and compared. Nothing else in the cluster is touched.',
  ]);
  if (!ok) return;
  ctx.stopLive();
  O.busy = 'write';
  O.msg = null;
  ctx.setBusy('coding');
  ctx.rerender();
  try {
    const r = await e.writeOptions(layout, target, (t) => progress(`${t}…`));
    ctx.log('info', `Car options written and verified (${r.words.length} words): ${describe(layout, b.original, draft).join('; ')}`);
    O.draft = {};
    O.msg = r.words.length
      ? { kind: 'ok', text: 'Written and verified. The cluster shows the change after it restarts: press “Restart cluster”, or switch the ignition off, wait 30 seconds and on again.', restart: true }
      : { kind: 'info', text: 'The cluster already had these settings: nothing was written.' };
  } catch (err) {
    O.msg = { kind: 'err', text: err instanceof CodingError ? err.message : `Write failed: ${(err as Error).message}. Read the cluster again before trying anything else.` };
    ctx.log('fault', `Car options write: ${O.msg.text}`);
  }
  O.busy = '';
  ctx.setBusy('');
  ctx.rerender();
}

async function restart(ctx: PageCtx) {
  if (!O.eeprom) return;
  O.busy = 'restart';
  ctx.rerender();
  const ok = await O.eeprom.restart().catch(() => false);
  O.busy = '';
  O.msg = ok ? { kind: 'ok', text: 'The cluster restarted (it may flash and beep: that is normal). Check the on-board computer.' } : { kind: 'warn', text: 'The cluster did not confirm the restart. Switch the ignition off, wait 30 seconds and switch it on again.' };
  ctx.rerender();
}

/** Draft that puts every option back to what the cluster had when it was first read. */
function originalDraft(layout: CodingLayout, b: Backup) {
  const d: Record<string, string> = {};
  for (const o of layout.options) {
    const was = currentValue(b.original, o);
    const now = currentValue(b.image, o);
    if (was && was.id !== now?.id) d[o.id] = was.id;
  }
  return d;
}

// ---------------------------------------------------------------- screen

function optionCard(ctx: PageCtx, o: ClusterOption, img: Uint8Array, busy: boolean) {
  const now = currentValue(img, o);
  const pick = O.draft[o.id] ?? now?.id;
  return h('div', { class: `op-card ${O.draft[o.id] ? 'chg' : ''}` },
    h('div', { class: 'op-head' }, h('b', {}, o.label), h('span', { class: 'op-now' }, 'Now: ', h('strong', {}, now?.label ?? `other (${rawText(img, o)})`))),
    h('p', { class: 'op-help' }, o.help),
    h('div', { class: 'op-seg', role: 'radiogroup', 'aria-label': o.label },
      o.values.map((v) => h('button', {
        class: `op-val ${pick === v.id ? 'on' : ''}`, role: 'radio', 'aria-checked': pick === v.id ? 'true' : 'false', disabled: busy,
        onclick: () => {
          if (v.id === now?.id) delete O.draft[o.id];
          else O.draft[o.id] = v.id;
          ctx.rerender();
        },
      }, v.label))));
}

function clusterTab(ctx: PageCtx): (Node | null)[] {
  const s = ctx.session();
  if (ctx.mode() === 'remote' || !hasDs2Link(s)) return [h('div', { class: 'empty' }, h('strong', {}, 'Only on the computer at the car'), 'Coding is never done over a remote session or with an ELM327 adapter. Use the K+DCAN cable on the computer connected to the car.')];
  if (O.owner && O.owner !== s) resetOptions();
  const c = cluster(ctx);
  if (!c) return [h('div', { class: 'empty' }, h('strong', {}, ctx.scanning() ? 'Looking for the cluster…' : 'The instrument cluster did not answer'), 'The cluster (IKE, address 0x80) must answer the scan. Ignition in position 2, cable in K-line mode with OBD pins 7 and 8 joined.')];
  if (!c.kind) return [h('div', { class: 'empty' }, h('strong', {}, 'Cluster not supported'), `This cluster (${c.m.scan!.variant ?? 'unknown'}) is not an E46 KOMBI46 / KOMBI46R.`)];

  // reuse a read made on the Gauge curve screen in this session
  const shared = sharedCluster();
  if (!O.eeprom && shared && shared.owner === s && shared.eeprom.kind === c.kind) {
    O.eeprom = shared.eeprom;
    O.owner = s;
    O.saved = shared.saved;
    prove(c, shared.eeprom.lastBackup!);
  }
  const b = O.eeprom?.lastBackup ?? null;
  const busy = !!O.busy || ctx.busy();
  const status = busy && O.busy ? h('div', { class: 'msg info', id: 'op-progress' }, O.busy === 'read' ? 'Reading the cluster…' : O.busy === 'write' ? 'Writing…' : 'Working…') : null;
  const msg = O.msg ? h('div', { class: `msg ${O.msg.kind}` }, O.msg.text, O.msg.restart ? h('div', { class: 'row' }, h('button', { class: 'btn', disabled: busy, onclick: () => restart(ctx) }, O.busy === 'restart' ? 'Restarting…' : 'Restart cluster')) : null) : null;
  const readBox = h('section', { class: 'cd-step' },
    h('h2', {}, h('span', { class: 'cd-n' }, '1'), 'Read the cluster'),
    h('p', {}, `${c.kind.toUpperCase()}, coding index ${String(c.m.scan!.ident.ID_COD_INDEX ?? '?').padStart(2, '0')}. Reading changes nothing; the whole cluster memory goes to a backup file in your downloads first.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', disabled: busy, onclick: () => readCluster(ctx) }, b ? 'Read again' : 'Read cluster'),
      b ? h('button', { class: 'btn', disabled: busy, onclick: () => { saveBackupFile(b); O.saved = true; ctx.rerender(); } }, 'Save backup file again') : null,
      b ? h('span', { class: 'note' }, `Read at ${new Date(b.readAt).toLocaleTimeString('en-GB')} · ${backupFileName(b)}`) : null));
  if (!b || !O.check) return [status, msg, readBox];
  if (!O.check.ok) return [status, msg, readBox, h('div', { class: 'msg warn' }, O.check.reason)];

  const layout = O.check.layout;
  const n = Object.keys(O.draft).length;
  const back = originalDraft(layout, b);
  const changes = h('section', { class: 'cd-step' },
    h('h2', {}, h('span', { class: 'cd-n' }, '2'), 'Choose'),
    h('div', { class: 'op-grid' }, layout.options.map((o) => optionCard(ctx, o, b.image, busy))));
  const writeBox = h('section', { class: 'cd-step' },
    h('h2', {}, h('span', { class: 'cd-n' }, '3'), 'Write'),
    n ? h('ul', { class: 'op-list' }, describe(layout, b.image, O.draft).map((t) => h('li', {}, t))) : h('p', { class: 'note' }, 'Pick a new value above. Nothing changes until you press Write.'),
    noWrite() ? h('div', { class: 'msg warn' }, NATIVE_NO_WRITE) : !O.saved ? h('div', { class: 'msg warn' }, 'Save the backup file first.') : null,
    noWrite() ? null : h('div', { class: 'row' },
      h('button', { class: 'btn danger', disabled: busy || !n || !O.saved, onclick: () => write(ctx, { ...O.draft }, n === 1 ? 'Write this change to the cluster?' : `Write ${n} changes to the cluster?`) }, O.busy === 'write' ? 'Writing…' : n > 1 ? `Write ${n} changes` : 'Write to cluster'),
      n ? h('button', { class: 'btn', disabled: busy, onclick: () => { O.draft = {}; ctx.rerender(); } }, 'Clear') : null,
      Object.keys(back).length ? h('button', { class: 'btn', disabled: busy || !O.saved, onclick: () => write(ctx, back, 'Put the original settings back?'), title: 'Writes back what the cluster had when it was first read in this session' }, 'Put back the original settings') : null),
    h('p', { class: 'note' }, `Only the bytes of these settings and the coding checksum (byte ${hex3(layout.checksum.at)}) can be written here; the checksum read from your cluster matched before anything was offered.`));
  return [status, msg, readBox, changes, writeBox];
}

const COMING: Record<Exclude<Tab, 'cluster'>, { title: string; module: string; items: string[] }> = {
  lights: {
    title: 'Light module (LCM)',
    module: 'LCM / LSZ, address 0xD0',
    items: [
      'Bulb check per lamp (cold and hot check): turn and brake lights, tail, number plate and fog lights, for LED bulbs that show “bulb failure”.',
      'Angel eyes / daytime running lights.',
      'Front fog lights with high beam, flash-to-pass.',
    ],
  },
  body: {
    title: 'Body module (ZKE / GM5)',
    module: 'GM5, address 0x00',
    items: [
      'Close windows and sunroof with the remote (comfort close).',
      'Lock the doors when driving off.',
      'Flash or beep when locking and unlocking.',
    ],
  },
};

export function renderOptions(ctx: PageCtx): (Node | null)[] {
  const head = h('div', { class: 'mh' }, h('div', {}, h('p', { class: 'kicker' }, 'Coding · one-click settings'), h('h1', {}, 'Car options')));
  const intro = h('p', { class: 'lede-sm' }, 'Settings the factory sets per country, changed in the module’s coding like NCS Expert or PA Soft do: pick the module, see what it holds now, choose and write. Every change starts with a backup and can be put back.');
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Modules' },
    ([['cluster', 'Instrument cluster'], ['lights', 'Lights (LCM)'], ['body', 'Body (ZKE)']] as [Tab, string][]).map(([id, label]) =>
      h('button', { class: 'tab', role: 'tab', 'aria-selected': O.tab === id ? 'true' : 'false', onclick: () => { O.tab = id; ctx.rerender(); } }, label, id !== 'cluster' ? h('small', { class: 'op-soon' }, 'soon') : null)));
  if (O.tab === 'cluster') return [head, intro, tabs, ...clusterTab(ctx), h('p', { class: 'refnote' }, 'The byte and bit of each setting come from the cluster’s coding data and were checked against every E46 cluster coding index; the coding checksum is recalculated like BMW’s coding job does. You use it at your own risk: keep the backup file.')];
  const t = COMING[O.tab];
  return [head, intro, tabs, h('div', { class: 'empty' }, h('strong', {}, `${t.title}: next`), `The ${t.module} settings are being mapped the same way as the cluster’s. Planned:`, h('ul', { class: 'op-list' }, t.items.map((i) => h('li', {}, i))))];
}
