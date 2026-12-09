/**
 * A sale paid by Humo read "Click" (staging, 2026-12-09): the box under each payment method and
 * the "money taken" message had Click's name written into the words, and the printed receipt had
 * no name for Humo at all. Each now names the provider that actually took the money.
 */
import fs from 'fs';
import path from 'path';

const LANGS = ['uz', 'ru', 'en'];
const locale = (lang) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', lang, 'sales.json'), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe.each(LANGS)('%s wording', (lang) => {
  const sales = locale(lang);

  test('the collected line and the taken message name the provider, not Click', () => {
    expect(sales.gateway.providerCollected).toContain('{{provider}}');
    expect(sales.gateway.providerCollected).not.toContain('Click');
    expect(sales.gateway.taken).toContain('{{provider}}');
    expect(sales.gateway.taken).not.toContain('Click');
    expect(sales.gateway.clickCollected).toBeUndefined();
  });

  test('every provider has a name to put there', () => {
    for (const p of ['click', 'payme', 'humo', 'uzcard']) {
      expect(sales.gateway[`method_${p}`]).toBeTruthy();
    }
  });

  test('the receipt has a name for Humo and Uzcard', () => {
    expect(sales.receipt.methodHumo).toBeTruthy();
    expect(sales.receipt.methodUzcard).toBeTruthy();
  });
});

describe('the code passes the provider in', () => {
  test('the payment row', () => {
    const src = read('components/PaymentMethodRow.jsx');
    expect(src).toContain("t('gateway.providerCollected'");
    expect(src).toContain('provider: t(`gateway.method_${method}`)');
  });

  test('the taken message', () => {
    expect(read('hooks/useGatewayMethods.js')).toContain(
      'provider: t(`gateway.method_${data.provider || scanProvider}`)',
    );
  });

  test.each(['pages/Sales.js', 'pages/Pos.js'])('%s prints Humo and Uzcard by name', (file) => {
    const src = read(file);
    expect(src).toMatch(/humo: tr?\('receipt\.methodHumo'/);
    expect(src).toMatch(/uzcard: tr?\('receipt\.methodUzcard'/);
  });
});
