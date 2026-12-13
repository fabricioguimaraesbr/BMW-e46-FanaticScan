// One-click options of the E46 instrument cluster (units, language, warning chimes), written in the cluster's coding
// data like NCS Expert / PA Soft do. Second controlled exception to "permanent writes are blocked" (asked for by the
// owner on 13/12/2026), with the same rules as the gauge curve: full EEPROM backup first, the cluster compared with
// the backup right before writing, only the bytes of the chosen options (and the coding checksum) are written, one
// word per telegram, every word read back.
//
// Where the numbers come from: the cluster's coding data description in the owner's NCS Expert data (KMB_E46.C02–C08
// for the KOMBI46 / KOMBI46R) and the checksum job of the coding SGBD (C_KMB46 C_CHECKSUM). Only the facts needed here
// (byte, bit mask, value) are written below; no BMW file is included. The byte addresses are EEPROM byte offsets, the
// same space the gauge curve uses (NCS puts the coolant curve of the early cluster at 0x0F0, where findCurve finds it).
//
// The coding area is protected by a checksum (one byte, XOR of a range of bytes; C_CHECKSUM recalculates it after
// every coding). Before anything is offered, the checksum read from the cluster has to match the one calculated here:
// if it does not, the cluster is shown read-only (our idea of the layout would be wrong for that cluster).

import type { ClusterKind } from './clusterEeprom';

export interface OptionValue {
  id: string;
  label: string;
  /** value inside the bit mask (not shifted) */
  raw: number;
}

export interface ClusterOption {
  id: string;
  label: string;
  help: string;
  /** one or more fields that are always set together (e.g. every distance unit) */
  fields: { byte: number; mask: number }[];
  values: OptionValue[];
}

export interface CodingLayout {
  kind: ClusterKind;
  /** coding indexes (ID_COD_INDEX of the ident) this layout is valid for */
  codingIndexes: number[];
  /** coding checksum: XOR of bytes [from, to] stored at byte `at` */
  checksum: { from: number; to: number; at: number };
  options: ClusterOption[];
}

const units = {
  consumption: [
    { id: 'l100', label: 'L/100 km', raw: 0 },
    { id: 'kml', label: 'km/L', raw: 3 },
    { id: 'mpguk', label: 'mpg (UK)', raw: 1 },
    { id: 'mpgus', label: 'mpg (US)', raw: 2 },
  ],
  distance: [
    { id: 'km', label: 'km · km/h', raw: 0 },
    { id: 'mi', label: 'miles · mph', raw: 1 },
  ],
  time: [
    { id: '24h', label: '24 h', raw: 0 },
    { id: '12h', label: '12 h (am/pm)', raw: 1 },
  ],
  temperature: [
    { id: 'c', label: '°C', raw: 0 },
    { id: 'f', label: '°F', raw: 1 },
  ],
  language: [
    { id: 'en', label: 'English (UK)', raw: 1 },
    { id: 'us', label: 'English (US)', raw: 2 },
    { id: 'de', label: 'German', raw: 0 },
    { id: 'it', label: 'Italian', raw: 3 },
    { id: 'es', label: 'Spanish', raw: 4 },
    { id: 'fr', label: 'French', raw: 6 },
  ],
  onOff: [
    { id: 'on', label: 'On', raw: 1 },
    { id: 'off', label: 'Off', raw: 0 },
  ],
  /** LICHTWARNUNG is inverted in the coding data: 0 = active */
  onOffInverted: [
    { id: 'on', label: 'On', raw: 0 },
    { id: 'off', label: 'Off', raw: 1 },
  ],
};

/** KOMBI46 (up to about 2002, 512 bytes), coding indexes 03–06: unit byte 0x49, chimes 0x4B/0x4C. Index 02 (the very
 * first clusters) has no separate speed-limit unit bit, so it is left out. */
const EARLY: CodingLayout = {
  kind: 'kombi46',
  codingIndexes: [3, 4, 5, 6],
  checksum: { from: 0x040, to: 0x1ff, at: 0x03f },
  options: [
    { id: 'consumption', label: 'Fuel consumption', help: 'Unit of the on-board computer’s current and average consumption.', fields: [{ byte: 0x49, mask: 0x18 }], values: units.consumption },
    { id: 'distance', label: 'Distance and speed', help: 'On-board computer range, average speed and speed limit warning. The odometer keeps counting in km; the speedometer needle scale does not change.', fields: [{ byte: 0x49, mask: 0x01 }, { byte: 0x49, mask: 0x20 }, { byte: 0x49, mask: 0x40 }, { byte: 0x49, mask: 0x80 }], values: units.distance },
    { id: 'time', label: 'Clock', help: '24-hour or 12-hour clock.', fields: [{ byte: 0x49, mask: 0x02 }], values: units.time },
    { id: 'temperature', label: 'Outside temperature', help: 'Unit of the outside temperature display.', fields: [{ byte: 0x49, mask: 0x04 }], values: units.temperature },
    { id: 'language', label: 'Language', help: 'Language of the on-board computer and check control texts (no Portuguese in the E46 cluster).', fields: [{ byte: 0x48, mask: 0x0f }], values: units.language },
    { id: 'beltchime', label: 'Seat belt chime', help: 'Chime when the driver’s belt is not fastened.', fields: [{ byte: 0x4b, mask: 0x08 }], values: units.onOff },
    { id: 'keychime', label: 'Key left in ignition chime', help: 'Chime when the driver’s door opens with the key in the ignition.', fields: [{ byte: 0x4b, mask: 0x01 }], values: units.onOff },
    { id: 'lightchime', label: 'Lights left on chime', help: 'Chime when the driver’s door opens with the lights on.', fields: [{ byte: 0x4c, mask: 0x40 }], values: units.onOffInverted },
  ],
};

/** KOMBI46R (about 2003 on, 2 KB), coding indexes 07–08: unit byte 0x71, chimes 0x72/0x77. */
const LATE: CodingLayout = {
  kind: 'kombi46r',
  codingIndexes: [7, 8],
  checksum: { from: 0x070, to: 0x16d, at: 0x16e },
  options: [
    { ...EARLY.options[0], fields: [{ byte: 0x71, mask: 0x30 }] },
    { ...EARLY.options[1], fields: [{ byte: 0x71, mask: 0x01 }, { byte: 0x71, mask: 0x08 }, { byte: 0x71, mask: 0x40 }, { byte: 0x71, mask: 0x80 }] },
    { ...EARLY.options[2], fields: [{ byte: 0x71, mask: 0x02 }] },
    { ...EARLY.options[3], fields: [{ byte: 0x71, mask: 0x04 }] },
    { ...EARLY.options[4], fields: [{ byte: 0x72, mask: 0x0f }] },
    { ...EARLY.options[5], fields: [{ byte: 0x77, mask: 0x02 }], values: units.onOffInverted },
    { ...EARLY.options[6], fields: [{ byte: 0x73, mask: 0x20 }], values: units.onOffInverted },
    { ...EARLY.options[7], fields: [{ byte: 0x72, mask: 0x80 }] },
  ],
};

export const LAYOUTS: CodingLayout[] = [EARLY, LATE];

const shift = (mask: number) => {
  let s = 0;
  while (!((mask >> s) & 1)) s++;
  return s;
};

export const fieldValue = (img: Uint8Array, f: { byte: number; mask: number }) => (img[f.byte] & f.mask) >> shift(f.mask);

/** Coding index from the cluster ident ('04', 4, '4'). */
export function codingIndex(ident: Record<string, unknown>): number | null {
  const v = ident.ID_COD_INDEX;
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

export type LayoutCheck =
  | { ok: true; layout: CodingLayout }
  | { ok: false; reason: string; layout?: CodingLayout };

export function calcChecksum(img: Uint8Array, cs: CodingLayout['checksum']): number {
  let x = 0;
  for (let i = cs.from; i <= cs.to; i++) x ^= img[i];
  return x;
}

/** Picks the layout for this cluster and proves it on the EEPROM image (size, coding index, checksum). */
export function layoutFor(kind: ClusterKind, ident: Record<string, unknown>, img: Uint8Array): LayoutCheck {
  const layout = LAYOUTS.find((l) => l.kind === kind)!;
  const idx = codingIndex(ident);
  if (idx === null) return { ok: false, reason: 'The cluster did not report its coding index.', layout };
  if (!layout.codingIndexes.includes(idx)) return { ok: false, reason: `Coding index ${String(idx).padStart(2, '0')} is not one we know for the ${kind.toUpperCase()} (known: ${layout.codingIndexes.map((n) => String(n).padStart(2, '0')).join(', ')}).`, layout };
  if (img.length <= layout.checksum.to) return { ok: false, reason: 'The EEPROM image is shorter than expected.', layout };
  const want = calcChecksum(img, layout.checksum);
  const have = img[layout.checksum.at];
  if (want !== have) return { ok: false, reason: `The coding checksum does not match (byte ${hex3(layout.checksum.at)} holds ${hex2(have)}, calculated ${hex2(want)}). Nothing is offered on this cluster: send the backup file to the developers.`, layout };
  return { ok: true, layout };
}

export const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
export const hex3 = (n: number) => n.toString(16).toUpperCase().padStart(3, '0');

/** Current value of an option; null when the fields disagree or hold a value not in the list. */
export function currentValue(img: Uint8Array, opt: ClusterOption): OptionValue | null {
  const raws = opt.fields.map((f) => fieldValue(img, f));
  if (raws.some((r) => r !== raws[0])) return null;
  return opt.values.find((v) => v.raw === raws[0]) ?? null;
}

/** Raw value(s) shown when currentValue is null (e.g. a language we do not list, mixed distance units). */
export function rawText(img: Uint8Array, opt: ClusterOption): string {
  return opt.fields.map((f) => String(fieldValue(img, f))).join('/');
}

/** New image with the chosen values and the checksum recalculated. Only option bytes and the checksum can differ. */
export function applyOptions(img: Uint8Array, layout: CodingLayout, choice: Record<string, string>): Uint8Array {
  const out = img.slice();
  for (const [id, valueId] of Object.entries(choice)) {
    const opt = layout.options.find((o) => o.id === id);
    const val = opt?.values.find((v) => v.id === valueId);
    if (!opt || !val) throw new Error(`Unknown option ${id}=${valueId}`);
    for (const f of opt.fields) out[f.byte] = (out[f.byte] & ~f.mask) | ((val.raw << shift(f.mask)) & f.mask);
  }
  out[layout.checksum.at] = calcChecksum(out, layout.checksum);
  return out;
}

/** Bytes that a write of options may touch: the option fields and the checksum. */
export function writableBytes(layout: CodingLayout): Set<number> {
  return new Set([...layout.options.flatMap((o) => o.fields.map((f) => f.byte)), layout.checksum.at]);
}

/** Checksum fix-up for other writes inside the checksummed range (the gauge curve of the early cluster). */
export function withChecksum(target: Uint8Array, layout: CodingLayout): Uint8Array {
  const out = target.slice();
  out[layout.checksum.at] = calcChecksum(out, layout.checksum);
  return out;
}
