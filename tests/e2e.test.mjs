// Testes de ponta a ponta do app no navegador (Chromium via Playwright), com dados fictícios.
// Rodar:  npm run test:e2e
// A data do navegador fica fixa em 24/11/2026, para os resultados não dependerem do dia em que rodam.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const TODAY = new Date('2026-11-24T12:00:00');
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

let server; let base; let browser;
before(async () => {
  server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    try {
      const file = join(ROOT, path.endsWith('/') ? `${path}index.html` : path);
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

/** Abre o app “sem login”, com dados vazios, num celular de 390px. */
async function openApp({ dialogs = [] } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (dialogs.shift() ?? '') : undefined));
  await page.clock.setFixedTime(TODAY);
  await page.goto(base);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('mimimei-modo', 'local'); });
  await page.reload();
  return page;
}
const text = async (page, sel) => ((await page.textContent(sel)) || '').replace(/\s+/g, ' ').trim();
/** Grava lançamentos direto no armazenamento do app (mesmo caminho que a interface usa). */
const seed = (page, list) => page.evaluate(async (items) => {
  const { store } = await import('/js/store.js');
  items.forEach((t) => store.add({ source: 'manual', category: 'Outros gastos', ...t }));
}, list);
const fatura = [
  { type: 'gasto', date: '2026-11-01', amount: 400, description: 'Farmácia', paidBy: 'Lari', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-03', amount: 340.58, description: 'Mercado', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-04', amount: 300, description: 'Jantar', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-05', amount: 1000, description: 'Passagem', paidBy: 'Outros', otherName: 'Thaís', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-05', amount: 57.76, description: 'Uber', paidBy: 'Outros', otherName: 'Thaís', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-06', amount: 99, description: 'Presente', paidBy: 'Outros', otherName: 'Papis', payment: 'Crédito', card: 'cartao' },
  { type: 'gasto', date: '2026-11-07', amount: 82.80, description: 'Pizza', paidBy: 'Outros', otherName: 'Thais e Lari', payment: 'Crédito', card: 'cartao' },
];

test('lança um gasto e não deixa lançar a mesma nota fiscal duas vezes', async () => {
  const page = await openApp();
  await page.click('[data-tab=lancar]');
  await page.fill('#tx-form [name=amount]', '42,50');
  await page.fill('#tx-form [name=description]', 'Padaria');
  await page.click('#form-submit');
  const chave = '35261176543210000198650020004567891876543210';
  await page.fill('#nf-text', chave); await page.click('#nf-read');
  assert.match(await text(page, '#nf-status'), /Nota lida/);
  await page.fill('#tx-form [name=amount]', '99'); await page.fill('#tx-form [name=place]', 'Mercado X');
  await page.click('#form-submit');
  await page.fill('#nf-text', chave); await page.click('#nf-read');
  assert.match(await text(page, '#nf-status'), /já foi lançada/);
  const n = await page.evaluate(async () => (await import('/js/store.js')).store.transactions.length);
  assert.equal(n, 2);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('importa extrato OFX e não duplica ao importar de novo', async () => {
  const page = await openApp();
  await page.click('[data-tab=importar]');
  await page.setInputFiles('#imp-file', join(FIX, 'extrato.ofx'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  assert.match(await text(page, '#imp-summary'), /4 lançamentos no arquivo · 4 novos/);
  await page.click('#imp-confirm');
  await page.click('[data-tab=importar]');
  await page.setInputFiles('#imp-file', join(FIX, 'extrato.ofx'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  assert.match(await text(page, '#imp-summary'), /4 já importados antes/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('fatura: parte de cada pessoa, nomes iguais juntos e “Thaís e Lari” dividido', async () => {
  const page = await openApp();
  await seed(page, fatura);
  await page.click('[data-tab=cartao]');
  await page.click('#fat-prev'); // fatura de novembro (11/10 a 10/11)
  assert.equal(await text(page, '#fat-total'), 'R$ 2.280,14');
  const rows = await page.$$eval('#fat-payers .payer-row', (r) => r.map((x) => `${x.dataset.name}=${x.querySelector('.num').firstChild.textContent.replace(/\s+/g, ' ').trim()}`));
  assert.deepEqual(rows, ['Lari=R$ 761,69', 'Robs=R$ 320,29', 'Thaís=R$ 1.099,16', 'Papis=R$ 99,00']);
  assert.equal(await text(page, '#fat-receive'), 'R$ 1.518,45');
  // marcar o Papis como acertado baixa a fatura a pagar
  await page.locator('#fat-table tr', { hasText: 'Presente' }).locator('.settled-cb').check();
  assert.equal(await text(page, '#fat-total'), 'R$ 2.181,14');
  assert.equal(await text(page, '#fat-receive'), 'R$ 1.419,45');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('fatura: tocar na pessoa mostra a parte dela por categoria', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'gasto', date: '2026-11-03', amount: 300, description: 'Mercado', category: 'Mercado', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
    { type: 'gasto', date: '2026-11-04', amount: 80, description: 'Pizza', category: 'Restaurante & Delivery', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
    { type: 'gasto', date: '2026-11-05', amount: 1000, description: 'Passagem', category: 'Lazer', paidBy: 'Outros', otherName: 'Thaís', payment: 'Crédito', card: 'cartao' },
    { type: 'gasto', date: '2026-11-07', amount: 82.80, description: 'Pizza com a Thaís', category: 'Restaurante & Delivery', paidBy: 'Outros', otherName: 'Thaís e Lari', payment: 'Crédito', card: 'cartao' },
  ]);
  await page.click('[data-tab=cartao]'); await page.click('#fat-prev');
  const cats = () => page.$$eval('#fat-person .pcat summary', (s) => s.map((x) => `${x.querySelector('.pcat-name').textContent}=${x.querySelector('.pcat-val').firstChild.textContent.replace(/\s+/g, ' ').trim()}`));
  await page.click('#fat-payers .payer-row[data-name="Thaís"] b');
  assert.deepEqual(await cats(), ['Lazer=R$ 1.000,00', 'Restaurante & Delivery=R$ 41,40']);
  assert.match(await text(page, '#fat-person .pc-top'), /R\$ 1\.041,40 em 2 gastos · falta R\$ 1\.041,40/);
  // abrir uma categoria mostra os gastos e a parte da pessoa
  await page.click('#fat-person .pcat summary:has-text("Restaurante")');
  assert.match(await text(page, '#fat-person .pcat[open] ul'), /Pizza com a Thaís R\$ 41,40 de R\$ 82,80/);
  // trocar para o Robs
  await page.click('#fat-payers .payer-row[data-name="Robs"] b');
  assert.deepEqual(await cats(), ['Mercado=R$ 150,00', 'Restaurante & Delivery=R$ 40,00']);
  // tocar de novo fecha
  await page.click('#fat-payers .payer-row[data-name="Robs"] b');
  assert.equal(await page.isVisible('#fat-person'), false);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('acertos: Pix de quem deve vira acerto (parcial) e não conta como renda', async () => {
  const page = await openApp();
  await seed(page, fatura);
  await page.click('[data-tab=importar]');
  await page.setInputFiles('#imp-file', join(FIX, 'extrato-acertos.csv'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  const choice = await page.$$eval('#imp-table tr[data-i]', (r) => r.map((x) => x.querySelector('.imp-settle')?.selectedOptions[0].textContent || ''));
  assert.match(choice[0], /Acerto do cartão: Thaís → Lari/);
  assert.match(choice[1], /Acerto do cartão: Robs → Lari/);
  assert.match(choice[2], /É entrada/);
  await page.click('#imp-confirm');
  await page.click('[data-tab=painel]');
  assert.match(await text(page, '#kpi-in'), /3\.000,00/);
  const alerts = await text(page, '#alerts');
  assert.match(alerts, /Thaís deve R\$ 599,16 a Lari/);
  assert.doesNotMatch(alerts, /Robs deve/);
  // registrar à mão o pagamento do Papis
  await page.click('[data-tab=cartao]'); await page.click('#fat-prev');
  await page.click('#settle-open'); await page.selectOption('#settle-who', 'Papis');
  assert.equal(await page.inputValue('#settle-form [name=amount]'), '99,00');
  await page.click('#settle-form button[type=submit]');
  assert.match(await text(page, '#fat-payers .payer-row[data-name=Papis]'), /✓ acertado/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('painel: dívida mostra só o mês, sem somar parcelas futuras', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'gasto', date: '2026-10-20', amount: 50, description: 'Cinema', paidBy: 'Outros', otherName: 'Thaís', payment: 'Crédito', card: 'cartao' },
  ]);
  // compra de 6x R$ 200 que a Thaís vai pagar: a 1ª parcela em novembro, as outras 5 previstas
  await page.click('[data-tab=cartao]');
  await page.fill('#card-form [name=date]', '2026-11-12');
  await page.fill('#card-form [name=amount]', '200');
  await page.fill('#card-form [name=description]', 'Celular');
  await page.fill('#card-form [name=installment]', '1/6');
  await page.click('#card-payer button:has-text("Outros")');
  await page.fill('#card-form [name=otherName]', 'Thaís');
  await page.click('#card-form button[type=submit]');
  await page.click('[data-tab=painel]');
  const nov = await text(page, '#alerts .alert-row:has-text("Thaís")');
  assert.match(nov, /Thaís deve R\$ 200,00 a Lari em novembro/);
  assert.match(nov, /\+ R\$ 50,00 de meses anteriores/);
  assert.match(nov, /R\$ 1\.000,00 em parcelas futuras \(não somadas\)/);
  await page.click('#period-next'); // dezembro: entra a 2ª parcela; o que é de antes aparece à parte
  const dez = await text(page, '#alerts .alert-row:has-text("Thaís")');
  assert.match(dez, /Thaís deve R\$ 200,00 a Lari em dezembro/);
  assert.match(dez, /\+ R\$ 250,00 de meses anteriores/);
  assert.match(dez, /R\$ 800,00 em parcelas futuras/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('Pix para quem paga as contas da casa é transferência, não gasto', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'gasto', date: '2026-11-05', amount: 1500, description: 'Aluguel', category: 'Aluguel', paidBy: 'Dividido com a casa' },
    { type: 'gasto', date: '2026-11-10', amount: 300, description: 'Luz', category: 'Luz', paidBy: 'Dividido com a casa' },
    // o problema: o Pix do Robs lançado como gasto soma de novo
    { type: 'gasto', date: '2026-11-06', amount: 600, description: 'Pix Lari contas', category: 'Aluguel', paidBy: 'Robs', payment: 'Pix' },
  ]);
  await page.click('[data-tab=painel]');
  assert.equal(await text(page, '#kpi-out'), 'R$ 1.800,00'); // 2/3 das contas (1.200) + Pix (600) em dobro
  // Ajustes: a Lari paga as contas da casa
  await page.click('[data-tab=ajustes]');
  await page.selectOption('#house-payer', 'Lari');
  // converter o Pix em transferência Robs → Lari
  await page.click('[data-tab=lista]');
  await page.fill('#list-search', 'Pix Lari');
  await page.click('#list-table tr[data-id]');
  await page.click('#tx-type [data-type=transferencia]');
  assert.equal(await page.inputValue('#tx-form [name=trFrom]'), 'Robs');
  assert.equal(await page.inputValue('#tx-form [name=trTo]'), 'Lari');
  assert.equal(await page.isVisible('#tx-form [name=category]'), false);
  await page.click('#form-submit');
  await page.click('[data-tab=painel]');
  assert.equal(await text(page, '#kpi-out'), 'R$ 1.200,00'); // só as contas
  assert.doesNotMatch(await text(page, '#alerts'), /Robs deve/); // parte do Robs (600) já paga pelo Pix
  // sem o Pix do mês seguinte, o painel avisa quanto o Robs deve das contas da casa
  await page.evaluate(async () => (await import('/js/store.js')).store.add({ type: 'gasto', date: '2026-12-05', amount: 1500,
    description: 'Aluguel dez', category: 'Aluguel', paidBy: 'Dividido com a casa', source: 'manual' }));
  await page.click('#period-next');
  assert.match(await text(page, '#alerts'), /Robs deve R\$ 500,00 a Lari em dezembro.*contas da casa/);
  // importar o extrato do Robs: “Pix enviado LARISSA …” vem como transferência
  await page.click('[data-tab=importar]');
  await page.setInputFiles('#imp-file', join(FIX, 'extrato-pix-casa.csv'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  const choice = await page.$$eval('#imp-table tr[data-i]', (r) => r.map((x) => x.querySelector('.imp-settle')?.selectedOptions[0].textContent || ''));
  assert.match(choice[0], /Robs → Lari: contas da casa \(não é gasto\)/);
  assert.match(choice[1], /É gasto/);
  await page.click('#imp-confirm');
  await page.click('[data-tab=painel]');
  assert.doesNotMatch(await text(page, '#alerts'), /Robs deve/);
  assert.equal(await text(page, '#kpi-out'), 'R$ 1.045,00'); // 2/3 do aluguel de dez (1.000) + padaria (45)
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('Pix das contas da casa não quita a parte do cartão', async () => {
  const page = await openApp();
  await page.evaluate(async () => (await import('/js/store.js')).store.setHousePayer('Lari'));
  await seed(page, [
    { type: 'gasto', date: '2026-11-05', amount: 900, description: 'Aluguel', category: 'Aluguel', paidBy: 'Dividido com a casa' },
    // parte do Robs no cartão da Lari: 488,13
    { type: 'gasto', date: '2026-11-20', amount: 976.26, description: 'Mercado grande', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
    // transferência antiga (sem “para quê”): Pix das contas, maior que a parte do Robs no aluguel (300)
    { type: 'acerto', date: '2026-11-25', amount: 800, from: 'Robs', to: 'Lari', description: 'Pix contas', category: '', paidBy: '', installment: '' },
  ]);
  await page.click('[data-tab=cartao]');
  const robs = () => text(page, '#fat-payers .payer-row[data-name=Robs]');
  assert.match(await robs(), /falta R\$ 488,13/); // o cartão continua pendente
  // a transferência ficou marcada como “contas da casa”
  await page.click('[data-tab=lista]'); await page.selectOption('#list-type', 'acerto');
  assert.match(await text(page, '#list-table tbody'), /transferência · contas da casa/);
  // um acerto do cartão, esse sim, quita a parte do cartão
  await page.click('[data-tab=lancar]');
  await page.click('#tx-type [data-type=transferencia]');
  assert.equal(await page.inputValue('#tx-form [name=trScope]'), 'casa'); // padrão: para quem paga as contas
  await page.selectOption('#tx-form [name=trScope]', 'cartao');
  await page.fill('#tx-form [name=amount]', '488,13');
  await page.click('#form-submit');
  await page.click('[data-tab=cartao]');
  assert.match(await robs(), /✓ acertado/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('sem “quem paga as contas”, Pix antigo entre vocês não quita o cartão; “ver acertos” explica', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'gasto', date: '2026-11-20', amount: 976.26, description: 'Mercado grande', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
    { type: 'gasto', date: '2026-11-21', amount: 40, description: 'Uber', paidBy: 'Dividido 50/50', payment: 'Crédito', card: 'cartao' },
    // Pix importado do extrato antes da correção (sem “para quê”)
    { type: 'acerto', date: '2026-11-25', amount: 800, from: 'Robs', to: 'Lari', description: 'Pix enviado - LARISSA BALBINO', category: '', paidBy: '', source: 'extrato' },
  ]);
  await page.click('[data-tab=cartao]');
  const robs = () => text(page, '#fat-payers .payer-row[data-name=Robs]');
  assert.match(await robs(), /falta R\$ 508,13/);
  // marcar um gasto como acertado: aparece “ver acertos”, que mostra o gasto marcado e o Pix (só registro)
  await page.locator('#fat-table tr', { hasText: 'Uber' }).locator('.settled-cb').check();
  await page.click('#fat-payers .payer-row[data-name=Robs] [data-act=why]');
  const why = await text(page, '#fat-why');
  assert.match(why, /Uber/);
  assert.match(why, /R\$ 800,00 · só registro/);
  // tocar no Pix abre a transferência para trocar o “para quê”
  await page.click('#fat-why [data-edit-acerto]');
  assert.equal(await page.inputValue('#tx-form [name=trScope]'), 'geral');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('aviso: transferência para as contas da casa sem as contas do mês lançadas', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'entrada', date: '2026-11-01', amount: 1440, description: 'Salário', category: 'Salário', paidBy: 'Robs' },
    { type: 'acerto', date: '2026-11-01', amount: 614.91, from: 'Robs', to: 'Lari', scope: 'casa', description: 'Aluguel + Contas', category: '', paidBy: '' },
  ]);
  await page.click('[data-tab=painel]');
  // sem “quem paga as contas”: pede para escolher
  assert.match(await text(page, '#alerts'), /Robs transferiu R\$ 614,91 para as contas da casa, mas ninguém está marcado/);
  await page.evaluate(async () => (await import('/js/store.js')).store.setHousePayer('Lari'));
  await page.click('[data-tab=lista]'); await page.click('[data-tab=painel]');
  // contas do mês ainda não lançadas
  const row = '#alerts .alert-row:has-text("ainda não foram lançadas")';
  assert.match(await text(page, row), /Robs transferiu R\$ 614,91 para as contas da casa de novembro/);
  assert.equal(await text(page, '#kpi-out'), 'R$ 0,00');
  await page.click(row);
  assert.equal(await page.getAttribute('.tab.active', 'data-tab'), 'ajustes');
  // lançadas as contas: a parte do Robs vira gasto e sobra crédito
  await seed(page, [
    { type: 'gasto', date: '2026-11-05', amount: 1500, description: 'Aluguel', category: 'Aluguel', paidBy: 'Dividido com a casa' },
    { type: 'gasto', date: '2026-11-10', amount: 300, description: 'Luz', category: 'Luz', paidBy: 'Dividido com a casa' },
  ]);
  await page.click('[data-tab=painel]');
  const alerts = await text(page, '#alerts');
  assert.doesNotMatch(alerts, /ainda não foram lançadas/);
  assert.match(alerts, /Contas da casa de novembro: Robs pagou R\$ 614,91 de R\$ 600,00.*crédito de R\$ 14,91/);
  assert.match(await text(page, '.person-card[data-person=Robs] .pc-bal'), /R\$ 840,00/); // 1.440 − 600
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('o mesmo Pix lançado à mão e depois importado não conta duas vezes', async () => {
  const page = await openApp({ dialogs: [] });
  await page.evaluate(async () => (await import('/js/store.js')).store.setHousePayer('Lari'));
  await seed(page, [
    { type: 'gasto', date: '2026-11-05', amount: 1561.53, description: 'Aluguel', category: 'Aluguel', paidBy: 'Dividido com a casa' },
  ]);
  // Robs lança à mão a transferência das contas
  await page.click('[data-tab=lancar]');
  await page.click('#tx-type [data-type=transferencia]');
  await page.fill('#tx-form [name=date]', '2026-11-01');
  await page.fill('#tx-form [name=amount]', '614,91');
  await page.fill('#tx-form [name=description]', 'Aluguel + Contas');
  await page.click('#form-submit');
  // lançar de novo o mesmo Pix: o app pergunta (o teste responde Cancelar)
  page.removeAllListeners('dialog');
  let asked = '';
  page.on('dialog', (d) => { asked = d.message().replace(/\s+/g, ' '); d.dismiss(); });
  await page.click('#tx-type [data-type=transferencia]');
  await page.fill('#tx-form [name=date]', '2026-11-02');
  await page.fill('#tx-form [name=amount]', '614,91');
  await page.click('#form-submit');
  assert.match(asked, /Já existe uma transferência de R\$ 614,91 de Robs para Lari em 01\/11\/2026/);
  // a Lari importa o extrato dela: o Pix do Robs vem desmarcado; o da terceira moradora, não é de ninguém da conta
  await page.click('[data-tab=importar]');
  await page.setInputFiles('#imp-file', join(FIX, 'extrato-lari-dez.csv'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  const rows = await page.$$eval('#imp-table tr[data-i]', (r) => r.map((x) => ({ on: x.querySelector('.imp-inc').checked, t: x.textContent })));
  assert.equal(rows[0].on, false);
  assert.match(rows[0].t, /parecido com transferência Robs → Lari de 01\/11\/2026/);
  await page.click('#imp-cancel');
  // painel: Robs pagou R$ 614,91 (uma vez só) de R$ 520,51
  await page.click('[data-tab=painel]');
  assert.match(await text(page, '#alerts'), /Robs pagou R\$ 614,91 de R\$ 520,51.*crédito de R\$ 94,40/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('caixinha da casa: saldo, depósito e gasto pago por ela (sem contar em dobro)', async () => {
  const page = await openApp();
  await page.click('[data-tab=ajustes]');
  await page.fill('#caixa-inicial', '200'); await page.press('#caixa-inicial', 'Tab');
  await page.click('[data-tab=painel]');
  assert.match(await text(page, '#caixa-body'), /Saldo hoje\s*R\$ 200,00/);
  // depósito pelo botão do quadro: categoria Caixinha, dividido com a casa
  await page.click('#caixa-card [data-caixa=depositar]');
  assert.equal(await page.inputValue('#tx-form [name=category]'), 'Caixinha');
  assert.equal(await page.inputValue('#tx-form [name=paidBy]'), 'Dividido com a casa');
  await page.fill('#tx-form [name=date]', '2026-11-05'); await page.fill('#tx-form [name=amount]', '100');
  await page.click('#form-submit');
  // usar a caixinha: conserto do chuveiro
  await page.click('[data-tab=painel]');
  await page.click('#caixa-card [data-caixa=usar]');
  assert.equal(await page.inputValue('#tx-form [name=paidBy]'), 'Caixinha da casa');
  await page.selectOption('#tx-form [name=category]', 'Gás'); // conta da casa não troca o “pago por”
  assert.equal(await page.inputValue('#tx-form [name=paidBy]'), 'Caixinha da casa');
  await page.fill('#tx-form [name=date]', '2026-11-12'); await page.fill('#tx-form [name=amount]', '45');
  await page.fill('#tx-form [name=description]', 'Conserto do chuveiro');
  await page.click('#form-submit');
  await page.click('[data-tab=painel]');
  const caixa = await text(page, '#caixa-body');
  assert.match(caixa, /Saldo hoje\s*R\$ 255,00/);
  assert.match(caixa, /\+R\$ 100,00 −R\$ 45,00/);
  assert.match(caixa, /Conserto do chuveiro/);
  // gastos do mês: só a parte de vocês no depósito (2/3 de 100), o conserto não conta de novo
  assert.equal(await text(page, '#kpi-out'), 'R$ 66,67');
  await page.click('[data-tab=lista]'); await page.fill('#list-search', 'chuveiro');
  assert.match(await text(page, '#list-table tbody'), /pago pela caixinha: R\$ 45,00/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('metas por categoria: atenção, estourou e aviso no painel', async () => {
  const page = await openApp({ dialogs: ['1.200,00'] });
  await seed(page, [
    { type: 'gasto', date: '2026-11-03', amount: 700, description: 'Compra do mês', category: 'Mercado', paidBy: 'Lari', payment: 'Pix' },
    { type: 'gasto', date: '2026-11-15', amount: 380, description: 'Feira', category: 'Mercado', paidBy: 'Lari', payment: 'Pix' },
    { type: 'gasto', date: '2026-11-10', amount: 340, description: 'iFood', category: 'Restaurante & Delivery', paidBy: 'Robs', payment: 'Pix' },
  ]);
  await page.click('[data-tab=painel]');
  await page.click('#chart-cat .cat-item[data-cat="Mercado"] [data-act=goal]');
  await page.evaluate(async () => (await import('/js/store.js')).store.setBudget('Restaurante & Delivery', 300));
  await page.click('[data-tab=lista]'); await page.click('[data-tab=painel]');
  assert.match(await text(page, '#chart-cat .cat-item[data-cat="Mercado"] .cat-meta'), /90% da meta/);
  assert.match(await text(page, '#chart-cat .cat-item[data-cat="Restaurante & Delivery"] .cat-meta'), /estourou em R\$ 40,00/);
  assert.match(await text(page, '#alerts'), /Mercado: R\$ 1\.080,00 de R\$ 1\.200,00/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('contas fixas: gera o mês seguinte para conferir, sem duplicar nem recriar excluída', async () => {
  const page = await openApp();
  await page.click('[data-tab=lancar]');
  await page.fill('#tx-form [name=date]', '2026-10-15');
  await page.fill('#tx-form [name=amount]', '129,90');
  await page.fill('#tx-form [name=description]', 'Academia');
  await page.check('#tx-form [name=repeat]');
  await page.click('#form-submit');
  await page.reload(); await page.waitForTimeout(600);
  const list = () => page.evaluate(async () => (await import('/js/store.js')).store.transactions
    .filter((t) => t.description === 'Academia').map((t) => `${t.date}${t.toConfirm ? '?' : ''}`).sort());
  assert.deepEqual(await list(), ['2026-10-15', '2026-11-15?']);
  await page.evaluate(async () => {
    const { store } = await import('/js/store.js');
    store.remove(store.transactions.find((t) => t.date === '2026-11-15').id);
  });
  await page.reload(); await page.waitForTimeout(600);
  assert.deepEqual(await list(), ['2026-10-15']);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('parcelas: compra 2/5 prevê 3/5 a 5/5 e a fatura real não duplica', async () => {
  const page = await openApp();
  await page.click('[data-tab=cartao]');
  await page.fill('#card-form [name=date]', '2026-11-04');
  await page.fill('#card-form [name=amount]', '120');
  await page.fill('#card-form [name=description]', 'Sofá');
  await page.fill('#card-form [name=installment]', '2/5');
  await page.click('#card-form button[type=submit]');
  const parcels = await page.evaluate(async () => (await import('/js/store.js')).store.transactions
    .filter((t) => t.description === 'Sofá').map((t) => `${t.date} ${t.installment}${t.projected ? ' prevista' : ''}`).sort());
  assert.deepEqual(parcels, ['2026-11-04 2/5', '2026-12-04 3/5 prevista', '2027-01-04 4/5 prevista', '2027-02-04 5/5 prevista']);
  await page.evaluate(() => { document.querySelector('#imp-file').click = () => {}; });
  await page.click('#card-import');
  await page.setInputFiles('#imp-file', join(FIX, 'fatura-parcela.csv'));
  await page.waitForSelector('#imp-review:not(.hidden)');
  const checked = await page.$$eval('#imp-table tr[data-i]', (r) => r.map((x) => x.querySelector('.imp-inc').checked));
  assert.deepEqual(checked, [false, true]); // parcela já prevista vem desmarcada; a padaria, marcada
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('lançar no crédito parcelado: total dividido, 1ª parcela agora e o resto previsto', async () => {
  const page = await openApp();
  await page.click('[data-tab=lancar]');
  await page.fill('#tx-form [name=date]', '2026-11-20');
  await page.fill('#tx-form [name=amount]', '1.000,00');
  await page.fill('#tx-form [name=description]', 'Geladeira');
  await page.selectOption('#tx-form [name=category]', 'Casa & Decoração');
  assert.equal(await page.isVisible('#tx-parc-wrap'), false); // só aparece no crédito
  await page.selectOption('#tx-form [name=payment]', 'Crédito');
  assert.equal(await page.isVisible('#tx-parc-wrap'), true);
  await page.selectOption('#tx-form [name=parcelas]', '3');
  assert.match(await text(page, '#tx-parc-hint'), /3x de R\$ 333,33/);
  await page.click('#form-submit');
  const parcels = await page.evaluate(async () => (await import('/js/store.js')).store.transactions
    .filter((t) => t.description === 'Geladeira').sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => `${t.date} ${t.installment} ${t.amount}${t.projected ? ' prevista' : ''}`));
  assert.deepEqual(parcels, ['2026-11-20 1/3 333.33', '2026-12-20 2/3 333.33 prevista', '2027-01-20 3/3 333.34 prevista']);
  // o formulário volta para “à vista” no próximo lançamento
  assert.equal(await page.inputValue('#tx-form [name=parcelas]'), '1');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('lista: filtros por pessoa e por forma de pagamento', async () => {
  const page = await openApp();
  await seed(page, [
    { type: 'gasto', date: '2026-11-18', amount: 100, description: 'Jantar', paidBy: 'Dividido 50/50', payment: 'Pix' },
    { type: 'gasto', date: '2026-11-17', amount: 82.80, description: 'Pizza', paidBy: 'Outros', otherName: 'Thaís e Lari', payment: 'Crédito', card: 'cartao' },
    { type: 'gasto', date: '2026-11-16', amount: 40, description: 'Uber', paidBy: 'Robs', payment: 'Débito' },
  ]);
  await page.click('[data-tab=lista]');
  await page.selectOption('#list-person', 'Lari');
  assert.match(await text(page, '#list-table tfoot'), /parte de Lari: gastos R\$ 91,40/);
  await page.selectOption('#list-person', '');
  await page.selectOption('#list-payment', 'pay:Débito');
  const rows = await page.$$eval('#list-table tbody tr[data-id]', (r) => r.length);
  assert.equal(rows, 1);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('nenhuma aba passa da largura do celular', async () => {
  const page = await openApp();
  await seed(page, fatura);
  for (const tab of ['painel', 'lancar', 'cartao', 'importar', 'lista', 'ajustes']) {
    await page.click(`[data-tab=${tab}]`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, `aba ${tab}`);
  }
  assert.deepEqual(page.errors, []);
  await page.close();
});
