(function () {
  'use strict';
  const catalog = window.RightsCatalog;
  const core = window.RightsCore;
  if (!catalog || !core) return;
  const $ = (id) => document.getElementById(id);
  const state = { benefits: [], letter: null, toast: null };
  const draftFieldIds = ['draftSituation', 'draftNeed', 'draftImpact', 'draftDocuments', 'draftQuestions'];
  const tabs = Array.from(document.querySelectorAll('[data-tab]'));

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function toast(message) {
    clearTimeout(state.toast);
    $('pageStatus').textContent = message;
    state.toast = setTimeout(() => { $('pageStatus').textContent = ''; }, 4500);
  }
  function selectTab(name, focus) {
    if (!['ordninger', 'brev', 'utkast'].includes(name)) name = 'ordninger';
    for (const tab of tabs) {
      const selected = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $('panel-' + tab.dataset.tab).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    history.replaceState(null, '', '#' + name);
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next !== undefined) { event.preventDefault(); selectTab(tabs[next].dataset.tab, true); }
    });
  }
  for (const button of document.querySelectorAll('[data-open-tab]')) button.addEventListener('click', () => selectTab(button.dataset.openTab, true));

  function selections() { return Array.from(document.querySelectorAll('[data-question]:checked'), (input) => input.value); }
  function updateChoiceCount() {
    const count = selections().length;
    $('choiceCount').textContent = count ? `${count} tema${count === 1 ? '' : 'er'} valgt.` : 'Ingen temaer valgt.';
  }
  function renderQuestions() {
    for (const group of new Set(catalog.questions.map((question) => question.group))) {
      const fieldset = make('fieldset', 'rh-question-group');
      fieldset.append(make('legend', '', group));
      const choices = make('div', 'rh-choices');
      for (const question of catalog.questions.filter((item) => item.group === group)) {
        const label = make('label', 'rh-choice');
        const input = make('input');
        input.type = 'checkbox'; input.value = question.id; input.dataset.question = question.id;
        input.addEventListener('change', updateChoiceCount);
        const words = make('span');
        words.append(make('strong', '', question.label), make('small', '', question.detail));
        label.append(input, words); choices.append(label);
      }
      fieldset.append(choices); $('questionGroups').append(fieldset);
    }
  }
  function officialLink(url, label, className) {
    const link = make('a', className, label);
    // URLs are curated constants, never text derived from a pasted document.
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !['www.nav.no', 'www.husbanken.no'].includes(parsed.hostname)) throw new Error('Kildelenken er ikke godkjent.');
    link.href = parsed.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    return link;
  }
  function openDraftFor(benefit) {
    $('draftBenefit').value = benefit.id;
    updateOfficialDraftLink();
    selectTab('utkast', true);
    $('draftSituation').focus();
  }
  function renderBenefits(all) {
    state.benefits = all ? catalog.benefits : core.matchBenefits(catalog, selections());
    if (!all && !state.benefits.length) {
      toast('Velg minst ett tema, eller trykk «Se alle 10 ordninger».');
      document.querySelector('[data-question]').focus();
      return;
    }
    const cards = $('benefitCards'); cards.replaceChildren();
    $('resultsTitle').textContent = all ? 'Alle ordningene i veiviseren' : 'Ordninger du kan undersøke';
    $('resultDescription').textContent = `${state.benefits.length} ${state.benefits.length === 1 ? 'ordning eller tjeneste' : 'ordninger og tjenester'}. Les vilkårene hos den offentlige kilden.`;
    for (const benefit of state.benefits) {
      const card = make('article', 'rh-benefit');
      card.append(make('span', 'rh-provider', benefit.provider), make('h3', '', benefit.name), make('p', '', benefit.summary), make('p', 'rh-caveat', benefit.caveat));
      const details = make('details');
      const summary = make('summary', '', 'Sjekkliste før du søker');
      const list = make('ul', 'rh-documents');
      benefit.documents.forEach((documentText, index) => {
        const li = make('li'); const label = make('label'); const input = make('input');
        input.type = 'checkbox'; input.dataset.doc = `${benefit.id}-${index}`;
        label.append(input, make('span', '', documentText)); li.append(label); list.append(li);
      });
      details.append(summary, list); card.append(details);
      const actions = make('div', 'rh-actions');
      const draft = make('button', 'rh-button rh-quiet', 'Lag utkast'); draft.type = 'button';
      draft.setAttribute('aria-label', `Lag utkast om ${benefit.name}`);
      draft.addEventListener('click', () => openDraftFor(benefit));
      actions.append(officialLink(benefit.url, benefit.provider.startsWith('Husbanken') ? 'Les hos Husbanken ↗' : 'Les hos NAV ↗', 'rh-button rh-secondary'), draft);
      card.append(actions); cards.append(card);
    }
    $('benefitResults').hidden = false;
    $('resultsTitle').focus();
  }
  function download(text, filename) {
    const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
    const link = make('a'); link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('Filen er klargjort for nedlasting. Du oppbevarer og sletter den selv.');
  }
  function checklistText() {
    const parts = ['NAV-GJENGEN · MIN SJEKKLISTE', 'Forslag til ordninger å undersøke. Dette er ikke en vurdering av retten til støtte. Listen er ikke uttømmende. Kilder kontrollert 29. november 2026.'];
    for (const benefit of state.benefits) {
      const lines = [benefit.name, benefit.summary, benefit.caveat, `Offisiell kilde: ${benefit.url}`];
      benefit.documents.forEach((text, index) => {
        const checked = document.querySelector(`[data-doc="${benefit.id}-${index}"]`)?.checked;
        lines.push(`${checked ? '[x]' : '[ ]'} ${text}`);
      });
      parts.push(lines.join('\n'));
    }
    return parts.join('\n\n');
  }
  function clearChoices() {
    for (const input of document.querySelectorAll('[data-question]')) input.checked = false;
    state.benefits = []; $('benefitCards').replaceChildren(); $('benefitResults').hidden = true; updateChoiceCount();
  }
  $('resetChoices').addEventListener('click', clearChoices);
  $('findBenefits').addEventListener('click', () => renderBenefits(false));
  $('showAll').addEventListener('click', () => renderBenefits(true));
  $('downloadChecklist').addEventListener('click', () => { if (state.benefits.length) download(checklistText(), 'nav-gjengen-sjekkliste.txt'); });

  function clearLetter() {
    $('letterText').value = ''; $('letterSections').replaceChildren(); $('letterGlossary').replaceChildren();
    $('letterResults').hidden = true; $('letterEmpty').hidden = false; $('letterStatus').textContent = ''; state.letter = null;
  }
  function readLetter() {
    const result = core.extractLetter($('letterText').value);
    if (!result.hasText) { $('letterStatus').textContent = 'Lim inn litt tekst først, eller prøv eksemplet.'; $('letterText').focus(); return; }
    state.letter = result;
    $('letterSections').replaceChildren(); $('letterGlossary').replaceChildren();
    for (const section of result.sections) {
      const card = make('section', 'rh-letter-section'); card.append(make('h4', '', section.title));
      if (section.excerpts.length) {
        const list = make('ul');
        for (const excerpt of section.excerpts) list.append(make('li', '', excerpt));
        card.append(list);
      } else card.append(make('p', '', 'Fant ingen tydelige nøkkelord. Det betyr ikke at dette mangler i brevet. Sjekk originalen.'));
      $('letterSections').append(card);
    }
    if (result.glossary.length) {
      const section = make('section', 'rh-glossary'); section.append(make('h4', '', 'Ord du kan møte'));
      const list = make('dl');
      for (const [word, meaning] of result.glossary) list.append(make('dt', '', word), make('dd', '', meaning));
      section.append(list); $('letterGlossary').append(section);
    }
    $('letterResults').hidden = false; $('letterEmpty').hidden = true;
    $('letterStatus').textContent = `Teksten er gjennomgått lokalt (${result.characters.toLocaleString('nb-NO')} tegn). Ingen tekst er lastet opp.`;
    $('letterResultsTitle').focus();
  }
  $('readLetter').addEventListener('click', readLetter);
  $('clearLetter').addEventListener('click', () => { clearLetter(); $('letterText').focus(); });
  $('exampleLetter').addEventListener('click', () => {
    $('letterText').value = 'FIKTIVT EKSEMPEL – dette er ikke et ekte vedtak.\n\nVedtak: Søknaden er ikke innvilget.\n\nBegrunnelse: Vi mangler opplysninger som er nødvendige for å vurdere om vilkårene er oppfylt.\n\nDokumentasjon: Vi ber deg ettersende dokumentasjonen omtalt i brevet.\n\nKlage: Du kan klage hvis du mener avgjørelsen er feil. Les den konkrete klagefristen i originalbrevet.\n\nKontakt oss hvis du trenger hjelp til å forstå vedtaket.';
    readLetter();
  });
  $('downloadLetter').addEventListener('click', () => {
    if (!state.letter) return;
    const parts = ['NAV-GJENGEN · OVERSIKT OVER BREV', 'Dette er nøkkelordbaserte utdrag, ikke en juridisk vurdering. Les originalbrevet. Ingen frist er beregnet.'];
    for (const section of state.letter.sections) parts.push(`${section.title}\n${section.excerpts.length ? section.excerpts.join('\n\n') : 'Ingen tydelige nøkkelord funnet. Sjekk originalen.'}`);
    parts.push('Offisiell veiledning: https://www.nav.no/klagerettigheter');
    download(parts.join('\n\n'), 'nav-gjengen-brevoversikt.txt');
  });

  function selectedBenefit() { return catalog.benefits.find((benefit) => benefit.id === $('draftBenefit').value); }
  function updateOfficialDraftLink() {
    const benefit = selectedBenefit();
    $('draftOfficial').href = benefit?.url || 'https://www.nav.no/';
    $('draftOfficial').textContent = benefit ? `Offisiell veiledning om ${benefit.name} ↗` : 'Åpne NAVs veiledning ↗';
  }
  function toggleDraftActions() {
    const empty = !$('draftOutput').value.trim();
    for (const id of ['downloadDraft', 'copyDraft', 'printDraft']) $(id).disabled = empty;
  }
  function clearDraft() {
    for (const id of draftFieldIds) $(id).value = '';
    $('draftOutput').value = ''; $('printContent').textContent = ''; $('draftStatus').textContent = '';
    $('draftPurpose').value = 'application'; $('draftBenefit').selectedIndex = 0;
    updateOfficialDraftLink(); toggleDraftActions();
  }
  function buildDraft() {
    const hasInput = draftFieldIds.some((id) => $(id).value.trim());
    if (!hasInput) { $('draftStatus').textContent = 'Fyll ut minst ett av tekstfeltene, så lager vi et utkast med dine egne ord.'; $('draftSituation').focus(); return; }
    $('draftOutput').value = core.buildDraft({ benefit: selectedBenefit()?.name, purpose: $('draftPurpose').value, situation: $('draftSituation').value, need: $('draftNeed').value, impact: $('draftImpact').value, documents: $('draftDocuments').value, questions: $('draftQuestions').value });
    toggleDraftActions(); $('draftStatus').textContent = 'Utkastet er klart. Kontroller og rediger før du bruker det. Ingen søknad er sendt.'; $('draftOutput').focus();
  }
  for (const benefit of catalog.benefits) { const option = make('option', '', benefit.name); option.value = benefit.id; $('draftBenefit').append(option); }
  const other = make('option', '', 'Jeg er usikker / noe annet'); other.value = 'other'; $('draftBenefit').append(other);
  $('draftBenefit').addEventListener('change', updateOfficialDraftLink);
  $('draftOutput').addEventListener('input', toggleDraftActions);
  $('buildDraft').addEventListener('click', buildDraft);
  $('clearDraft').addEventListener('click', clearDraft);
  $('downloadDraft').addEventListener('click', () => { if ($('draftOutput').value.trim()) download($('draftOutput').value, 'nav-gjengen-soknadsutkast.txt'); });
  $('copyDraft').addEventListener('click', async () => {
    const value = $('draftOutput').value;
    if (!value.trim()) return;
    try { await navigator.clipboard.writeText(value); $('draftStatus').textContent = 'Kopiert. Utklippstavlen kan være tilgjengelig for andre apper på enheten din.'; }
    catch { $('draftOutput').focus(); $('draftOutput').select(); $('draftStatus').textContent = 'Teksten er markert. Bruk Kopier på enheten din.'; }
  });
  $('printDraft').addEventListener('click', () => {
    if (!$('draftOutput').value.trim()) return;
    $('printContent').textContent = $('draftOutput').value;
    document.body.classList.add('rh-print-mode');
    window.print();
  });
  window.addEventListener('afterprint', () => { document.body.classList.remove('rh-print-mode'); $('printContent').textContent = ''; });
  function clearEverything(announce) {
    clearChoices(); clearLetter(); clearDraft();
    if (announce) toast('Valg, brev og utkast er tømt på denne siden. Nedlastede filer og utklippstavlen må du eventuelt slette selv.');
  }
  $('clearEverything').addEventListener('click', () => clearEverything(true));
  // No localStorage, sessionStorage, cookies, fetch, analytics or remote models.
  // Also clear back/forward-cache DOM state, not only the current JS references.
  window.addEventListener('pagehide', () => clearEverything(false));
  window.addEventListener('pageshow', (event) => { if (event.persisted) clearEverything(false); });
  renderQuestions(); clearEverything(false);
  selectTab(location.hash.slice(1));
  const age = (Date.now() - new Date(catalog.reviewed + 'T00:00:00Z').getTime()) / 86400000;
  if (age > 60) { $('sourceAge').hidden = false; $('sourceAge').textContent = 'Det er over to måneder siden katalogen ble kontrollert. Bruk de offisielle lenkene for å sjekke eventuelle endringer.'; }
})();
