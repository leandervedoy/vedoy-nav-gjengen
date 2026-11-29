(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RightsCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_LETTER = 50000;
  const glossary = [
    ['vedtak', 'NAVs avgjørelse i en sak. Les både konklusjonen og begrunnelsen.'],
    ['klagefrist', 'Fristen som gjelder for å klage. Finn den i originalbrevet og spør avsender hvis du er usikker.'],
    ['virkningstidspunkt', 'Tidspunktet en avgjørelse eller endring gjelder fra.'],
    ['arbeidsevne', 'Muligheten til å utføre arbeid, vurdert i sammenheng med situasjonen din.'],
    ['inntektsevne', 'Muligheten til å skaffe inntekt gjennom arbeid.'],
    ['ettersend', 'Å sende inn flere opplysninger eller dokumenter til en eksisterende sak.'],
    ['meldekort', 'En rapport til NAV om blant annet arbeid og aktivitet i en periode. Følg veiledningen for ytelsen din.']
  ];

  function matchBenefits(catalog, selected) {
    const allowed = new Set(catalog.questions.map((item) => item.id));
    const choices = new Set(Array.from(selected || []).filter((item) => allowed.has(item)));
    if (!choices.size) return [];
    return catalog.benefits.filter((benefit) => benefit.tags.some((tag) => choices.has(tag)));
  }

  function extractLetter(value) {
    const text = String(value || '').slice(0, MAX_LETTER).replace(/\r\n?/g, '\n').trim();
    const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const categories = [
      { id: 'decision', title: 'Utdrag om avgjørelsen', test: /vedtak|innvilg|avsl[aå]g|avsl[aå]tt|opphør|stans|avvist/i },
      { id: 'reason', title: 'Utdrag om begrunnelsen', test: /begrunn|fordi|vurder|vilkår|oppfyll|hjemmel|§/i },
      { id: 'deadline', title: 'Utdrag om frister og klage', test: /frist|klag|innen|senest/i },
      { id: 'action', title: 'Utdrag om det du må gjøre', test: /dokumentasjon|ettersend|må sende|må levere|ber deg|meld fra|meldekort/i }
    ];
    // We preserve the source wording and its negation. No generated entitlement
    // decision or deadline calculation is inferred from a keyword match.
    const sections = categories.map((category) => ({ id: category.id, title: category.title, excerpts: lines.filter((line) => category.test.test(line)).slice(0, 6).map((line) => line.length > 550 ? `${line.slice(0, 550)} … [utdrag forkortet; les hele avsnittet i originalen]` : line) }));
    return { sections, glossary: glossary.filter(([word]) => text.toLocaleLowerCase('nb-NO').includes(word)), characters: text.length, hasText: Boolean(text) };
  }

  function buildDraft(input) {
    const clean = (value, maximum = 5000) => String(value || '').replace(/\r\n?/g, '\n').trim().slice(0, maximum);
    const name = clean(input.benefit, 180) || 'ordningen jeg vil undersøke';
    const purpose = input.purpose === 'question' ? 'Spørsmål før søknad' : 'Forberedelse til søknad';
    const blocks = [`${purpose}: ${name}`, 'Dette er mitt eget utkast. Det må kontrolleres, tilpasses og sendes gjennom riktig kanal. Det er ikke sendt fra NAV-gjengen.'];
    if (clean(input.situation)) blocks.push(`Min situasjon\n${clean(input.situation)}`);
    if (clean(input.need)) blocks.push(`Dette ber jeg om hjelp til\n${clean(input.need)}`);
    if (clean(input.impact)) blocks.push(`Slik påvirker dette hverdagen eller arbeidet mitt\n${clean(input.impact)}`);
    if (clean(input.documents)) blocks.push(`Dokumentasjon jeg har eller vil innhente\n${clean(input.documents)}`);
    if (clean(input.questions)) blocks.push(`Dette trenger jeg avklaring om\n${clean(input.questions)}`);
    blocks.push('Jeg ber om veiledning om riktig søknad og hvilken dokumentasjon dere trenger.');
    return blocks.join('\n\n');
  }
  return Object.freeze({ matchBenefits, extractLetter, buildDraft, MAX_LETTER });
});
