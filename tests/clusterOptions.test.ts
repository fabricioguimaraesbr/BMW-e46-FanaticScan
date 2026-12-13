// Cluster options (units, language, chimes): the option table, the coding checksum, the write on the simulated cluster,
// and (with NCS_DIR, the owner's NCS Expert DATEN/E46 folder) the table checked against BMW's coding data.
import { existsSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { ClusterEeprom } from '../src/core/coding/clusterEeprom';
import { LAYOUTS, applyOptions, calcChecksum, currentValue, layoutFor, writableBytes } from '../src/core/coding/clusterOptions';
import { NativeSession } from '../src/core/native/NativeSession';
import { Kombi46, createE46 } from '../src/core/sim/e46';
import { SimChannel } from '../src/core/sim/SimChannel';
import { DriveCycle } from '../src/core/sim/drive';
import { ObdInterface } from '../src/core/transport/ObdInterface';
import { readCodingFile } from '../scripts/ncs';

const NCS_DIR = process.env.NCS_DIR ?? '/mnt/user-data/uploads/ec-apps/NCSEXPER/DATEN/E46';

/** NCS parameter names behind each option, and the NCS value name of each of our values. */
const NCS: Record<string, { params: string[]; values: Record<string, string> }> = {
  consumption: { params: ['VERBRAUCH_D1'], values: { l100: 'l/100km', kml: 'km/l', mpguk: 'mpg_uk', mpgus: 'mpg_us' } },
  distance: { params: ['WEG_EINHEIT', 'WEG_DURCHSCHNITT', 'WEG_REICHWEITE', 'WEG_LIMIT'], values: { km: 'km|km/h', mi: 'mls|mph' } },
  time: { params: ['ZEIT_EINHEIT'], values: { '24h': '24_stunden', '12h': '12_stunden' } },
  temperature: { params: ['TEMPERATUR_EINHEIT'], values: { c: 'grad_c', f: 'grad_f' } },
  language: { params: ['SPRACHE'], values: { de: 'deutsch', en: 'englisch', us: 'us', it: 'italienisch', es: 'spanisch', fr: 'franzoesisch' } },
  beltchime: { params: ['AKUSTIK_GURT_WARN'], values: { on: 'aktiv', off: 'nicht_aktiv' } },
  keychime: { params: ['ZUENDSCHLUESSEL_WARNUNG'], values: { on: 'aktiv', off: 'nicht_aktiv' } },
  lightchime: { params: ['LICHTWARNUNG'], values: { on: 'aktiv', off: 'nicht_aktiv' } },
};

async function simCluster(kind: 'kombi46' | 'kombi46r' = 'kombi46') {
  const kombi = new Kombi46(new DriveCycle(340), kind);
  const channel = new SimChannel([...createE46({ cluster: false }), kombi]);
  const iface = new ObdInterface(channel);
  await iface.connect();
  const s = new NativeSession({ channel, iface });
  return { kombi, eeprom: new ClusterEeprom(s, kind) };
}

describe('cluster options', () => {
  it('reads, proves and changes the options on the simulated KOMBI46', async () => {
    const { kombi, eeprom } = await simCluster();
    const b = await eeprom.readAll(undefined, { ID_COD_INDEX: '04' });
    const check = layoutFor('kombi46', { ID_COD_INDEX: '04' }, b.image);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const L = check.layout;
    const cons = L.options.find((o) => o.id === 'consumption')!;
    expect(currentValue(b.image, cons)?.id).toBe('l100');

    const target = applyOptions(b.image, L, { consumption: 'kml', time: '12h' });
    expect(target[0x49] & 0x18).toBe(0x18);
    expect(target[0x49] & 0x02).toBe(0x02);
    expect(target[0x3f]).toBe(calcChecksum(target, L.checksum));
    const changed = [...target.keys()].filter((i) => target[i] !== b.image[i]);
    expect(changed.every((i) => writableBytes(L).has(i))).toBe(true);

    const r = await eeprom.writeOptions(L, target);
    expect(r.words.sort()).toEqual([0x1f, 0x24]);
    expect(currentValue(kombi.eeprom, cons)?.id).toBe('kml');
    expect(layoutFor('kombi46', { ID_COD_INDEX: '04' }, kombi.eeprom).ok).toBe(true);
    // the gauge curve and everything else stayed as they were
    for (let i = 0; i < kombi.eeprom.length; i++) if (i !== 0x3f && i !== 0x49) expect(kombi.eeprom[i]).toBe(b.original[i]);
  }, 30000);

  it('refuses unknown coding indexes, bad checksums and writes outside the option bytes', async () => {
    const { eeprom } = await simCluster();
    const b = await eeprom.readAll(undefined, { ID_COD_INDEX: '04' });
    expect(layoutFor('kombi46', { ID_COD_INDEX: '09' }, b.image).ok).toBe(false);
    expect(layoutFor('kombi46', {}, b.image).ok).toBe(false);
    const broken = b.image.slice();
    broken[0x100] ^= 1;
    const bad = layoutFor('kombi46', { ID_COD_INDEX: '04' }, broken);
    expect(bad.ok).toBe(false);
    const L = LAYOUTS[0];
    const sneaky = applyOptions(b.image, L, { consumption: 'kml' });
    sneaky[0xf2] ^= 0xff; // gauge curve byte, with a checksum that covers it
    sneaky[0x3f] = calcChecksum(sneaky, L.checksum);
    await expect(eeprom.writeOptions(L, sneaky)).rejects.toThrow(/outside/);
  }, 30000);

  it('works on the simulated KOMBI46R', async () => {
    const { kombi, eeprom } = await simCluster('kombi46r');
    const b = await eeprom.readAll(undefined, { ID_COD_INDEX: '08' });
    const check = layoutFor('kombi46r', { ID_COD_INDEX: '08' }, b.image);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    await eeprom.writeOptions(check.layout, applyOptions(b.image, check.layout, { consumption: 'kml', lightchime: 'off' }));
    expect(kombi.eeprom[0x71] & 0x30).toBe(0x30);
    expect(kombi.eeprom[0x72] & 0x80).toBe(0x80);
    expect(layoutFor('kombi46r', { ID_COD_INDEX: '08' }, kombi.eeprom).ok).toBe(true);
  }, 60000);

  it.skipIf(!existsSync(NCS_DIR))('matches BMW’s coding data for every coding index (NCS_DIR)', () => {
    for (const layout of LAYOUTS) {
      for (const idx of layout.codingIndexes) {
        const params = readCodingFile(NCS_DIR, `KMB_E46.C${String(idx).padStart(2, '0')}`);
        const checksum = params.find((p) => p.name === 'CHECKSUM')!;
        expect(checksum.byte, `checksum C0${idx}`).toBe(layout.checksum.at);
        for (const opt of layout.options) {
          const map = NCS[opt.id];
          expect(opt.fields.length, `${opt.id} C0${idx}`).toBe(map.params.length);
          opt.fields.forEach((f, k) => {
            const p = params.find((x) => x.name === map.params[k]);
            expect(p, `${map.params[k]} in C0${idx}`).toBeTruthy();
            expect([p!.byte, p!.mask[0]], `${p!.name} C0${idx}`).toEqual([f.byte, f.mask]);
            for (const v of opt.values) {
              const names = map.values[v.id].split('|');
              const ncs = p!.values.find((x) => names.includes(x.name));
              expect(ncs?.data[0], `${p!.name}=${v.id} C0${idx}`).toBe(v.raw);
            }
          });
        }
      }
    }
  });
});
