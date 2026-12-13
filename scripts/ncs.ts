// Reader for NCS Expert coding data files (DATEN/<series>/*.Cxx and SWT*.dat), used only to check the cluster option
// table in src/core/coding/clusterOptions.ts against the owner's NCS data (tests, NCS_DIR). Nothing of it ships.
//   npx tsx scripts/ncs.ts $NCS_DIR KMB_E46.C06 [filter]
// Record layout: [length][type hi][type lo][length bytes of data][checksum]. Types 0x03/0x04/0x05 describe the tables;
// 0x06/0x07 = coding blocks, 0x11/0x12 = parameter (FSW) at byte address with mask, 0x10 = value (PSW) of the last FSW.
// Field formats: {X} = optional (a 00 byte when absent, else 01 + value), (X) = array (u16 count + items), W = u16 LE.
import { readFileSync } from 'fs';
import { join } from 'path';

export interface NcsParam {
  block: string;
  byte: number;
  length: number;
  name: string;
  mask: number[];
  values: { name: string; data: number[] }[];
  direct: boolean;
}

function* records(d: Uint8Array) {
  let i = 0;
  while (i < d.length) {
    const len = d[i];
    yield { type: (d[i + 1] << 8) | d[i + 2], data: d.subarray(i + 3, i + 3 + len) };
    i += 4 + len;
  }
}

const cstr = (b: Uint8Array) => Buffer.from(b.subarray(0, b.indexOf(0) < 0 ? b.length : b.indexOf(0))).toString('latin1');

export function keywords(file: string): Map<number, string> {
  const m = new Map<number, string>();
  for (const r of records(readFileSync(file))) if (r.type === 0x100) m.set(r.data[0] | (r.data[1] << 8), cstr(r.data.subarray(2)));
  return m;
}

export function readCodingFile(dir: string, name: string): NcsParam[] {
  const fsw = keywords(join(dir, 'SWTFSW06.dat'));
  const psw = keywords(join(dir, 'SWTPSW06.dat'));
  const out: NcsParam[] = [];
  let block = '';
  let cur: NcsParam | null = null;
  for (const { type, data: d } of records(readFileSync(join(dir, name)))) {
    if (type === 0x600 || type === 0x700) block = cstr(d.subarray(7));
    else if (type === 0x1100 || type === 0x1200) {
      let i = d[0] ? 5 : 1; // optional block number
      const byte = d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24);
      i += 4;
      const length = d[i] | (d[i + 1] << 8);
      const id = d[i + 2] | (d[i + 3] << 8);
      i += 4;
      i += d[i] ? 2 : 1; // optional index
      const n = d[i] | (d[i + 1] << 8);
      const mask = [...d.subarray(i + 2, i + 2 + n)];
      cur = { block, byte, length, name: fsw.get(id) ?? `0x${id.toString(16)}`, mask, values: [], direct: type === 0x1100 };
      out.push(cur);
    } else if (type === 0x1000 && cur) {
      const n = d[2] | (d[3] << 8);
      cur.values.push({ name: psw.get(d[0] | (d[1] << 8)) ?? '?', data: [...d.subarray(4, 4 + n)] });
    }
  }
  return out;
}

if (process.argv[1]?.endsWith('ncs.ts')) {
  const [dir, file, filter] = process.argv.slice(2);
  for (const p of readCodingFile(dir, file)) {
    if (filter && !p.name.includes(filter)) continue;
    console.log(`${p.byte.toString(16).padStart(4, '0')} ${p.mask.map((m) => m.toString(16).padStart(2, '0')).join(' ')} ${p.name} [${p.block}]${p.direct ? ' DIRECT' : ''}`);
    for (const v of p.values) console.log(`      ${v.name} ${v.data.map((m) => m.toString(16).padStart(2, '0')).join(' ')}`);
  }
}
