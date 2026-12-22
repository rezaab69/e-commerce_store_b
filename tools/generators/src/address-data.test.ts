import { describe, expect, it } from 'vitest';

import { addressData, type Source } from './address-data.ts';

const DEFAULTS: Source = { fmt: '%N%n%A%n%C', require: 'AC', state_name_type: 'province' };

async function dataOf(countries: Readonly<Record<string, Source>>): Promise<string> {
  const { file } = await addressData((path) =>
    Promise.resolve(
      path === ''
        ? { countries: Object.keys(countries).join('~') }
        : (countries[path.slice(1)] ?? DEFAULTS),
    ),
  );
  return file;
}

describe('the data of countries’ addresses', () => {
  it('is sorted, and falls back to the source’s defaults', async () => {
    const file = await dataOf({ BB: {}, AA: { require: 'A', lang: 'en' } });
    expect(file.indexOf('"AA"')).toBeLessThan(file.indexOf('"BB"'));
    expect(file).toContain('"required": "AC"');
    expect(file).toContain('CC BY 4.0');
  });

  it('gives a region its ISO code, else the source’s, else one from its Latin name', async () => {
    const file = await dataOf({
      AA: {
        fmt: '%A%n%C %S %Z',
        require: 'ACSZ',
        zip: '\\d{5}',
        zipex: '12345,54321',
        sub_keys: 'One~TW~São João~九',
        sub_isoids: '01~~~',
        sub_lnames: '~~~Nine Isles',
      },
    });
    expect(file).toContain('01=One|TW=TW|SAO-JOAO=São João|NINE-ISLES=九=Nine Isles');
    expect(file).toContain('"regionLabel": "province"');
    expect(file).toContain('"postalExample": "12345"');
    expect(file).not.toContain('printRegionCode');
  });

  it('says where envelopes show the region’s code', async () => {
    const file = await dataOf({ AA: { fmt: '%A %S', sub_keys: 'CA~NY', sub_names: 'C~N' } });
    expect(file).toContain('"printRegionCode": true');
    expect(file).toContain('CA=C|NY=N');
  });

  it('leaves out regions that addresses do not name, or that are countries themselves', async () => {
    const file = await dataOf({
      AD: { fmt: '%A%n%C', require: 'AS', sub_keys: 'X' },
      CN: { fmt: '%A%S', sub_keys: '安徽省~香港', sub_isoids: 'AH~HK' },
    });
    expect(file).toContain('"required": "A"');
    expect(file).not.toContain('HK');
  });

  it('stops at what would make a region ambiguous', async () => {
    const twice = { fmt: '%A%S', sub_keys: 'A~B', sub_isoids: '1~1' };
    await expect(dataOf({ AA: twice })).rejects.toThrow('two regions of one code');
    await expect(dataOf({ AA: { fmt: '%A%S', sub_keys: '九' } })).rejects.toThrow('No code');
    await expect(dataOf({ AA: { fmt: '%A%S', sub_keys: 'A|B' } })).rejects.toThrow('separator');
  });
});
