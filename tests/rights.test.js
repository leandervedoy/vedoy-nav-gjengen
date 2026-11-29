const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../rights-core');
const catalog = require('../data/rights-catalog');

test('no answers do not imply eligibility; unknown answers cannot add matches', () => {
  assert.deepEqual(core.matchBenefits(catalog, []), []);
  assert.deepEqual(core.matchBenefits(catalog, ['unknown', '__proto__']), []);
  assert.deepEqual(core.matchBenefits(catalog, ['housing']).map((item) => item.id), ['housing']);
});

test('benefits are unique when multiple selected topics overlap', () => {
  const result = core.matchBenefits(catalog, ['necessities', 'debt', 'necessities']);
  assert.equal(result.length, new Set(result.map((item) => item.id)).size);
  assert.ok(result.some((item) => item.id === 'social'));
  assert.ok(result.some((item) => item.id === 'debt'));
});

test('every benefit has an official HTTPS source, concrete checklist, and valid question tags', () => {
  const ids = new Set(catalog.questions.map((item) => item.id));
  assert.equal(catalog.benefits.length, 10);
  for (const benefit of catalog.benefits) {
    const url = new URL(benefit.url);
    assert.equal(url.protocol, 'https:');
    assert.ok(['www.nav.no', 'www.husbanken.no'].includes(url.hostname));
    assert.ok(benefit.tags.every((tag) => ids.has(tag)));
    assert.ok(benefit.documents.length >= 3);
  }
});

test('letter extractor preserves negation instead of manufacturing an approval', () => {
  const result = core.extractLetter('Vedtak: Søknaden er ikke innvilget.\nBegrunnelse: Vilkårene er ikke oppfylt.\nKlagefristen står i vedlegget.');
  assert.deepEqual(result.sections.find((s) => s.id === 'decision').excerpts, ['Vedtak: Søknaden er ikke innvilget.']);
  assert.ok(result.sections.find((s) => s.id === 'deadline').excerpts.includes('Klagefristen står i vedlegget.'));
  assert.equal(result.deadline, undefined);
  assert.equal(result.eligible, undefined);
});

test('letter analysis is bounded and does not convert HTML into markup', () => {
  const text = 'Vedtak: <img src=x onerror=alert(1)>\n' + 'x'.repeat(60000);
  const result = core.extractLetter(text);
  assert.equal(result.characters, core.MAX_LETTER);
  assert.equal(result.sections[0].excerpts[0], 'Vedtak: <img src=x onerror=alert(1)>');
  assert.equal(core.extractLetter('  ').hasText, false);
});

test('application draft uses only supplied facts and never claims submission', () => {
  const draft = core.buildDraft({ benefit: 'Bostøtte', purpose: 'question', situation: 'Jeg flyttet i oktober.', need: 'Veiledning om søknaden.' });
  assert.ok(draft.startsWith('Spørsmål før søknad: Bostøtte'));
  assert.ok(draft.includes('Jeg flyttet i oktober.'));
  assert.ok(draft.includes('Det er ikke sendt fra NAV-gjengen.'));
  assert.ok(!draft.includes('Slik påvirker'));
});
