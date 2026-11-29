"use strict";

// This is a transparent rules filter, not a claim that an AI checked accuracy.
// Flagged content goes to a real moderator; obvious identifiers never publish.
function moderateContent(title, content) {
  const text = `${title}\n${content}`.normalize("NFKC");
  const personal = [
    /\b\d{6}\s?\d{5}\b/u,
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu,
    /\b(?:personnummer|fødselsnummer|saksnummer|kontonummer)\s*[:#-]?\s*[a-z0-9-]{5,}\b/iu,
    /\b(?:tlf|telefon|mobil)\s*[:#-]?\s*(?:\+47\s*)?\d[\d\s-]{6,}\d\b/iu,
  ];
  if (personal.some((rule) => rule.test(text))) return { decision: "block", reason: "Fjern personopplysninger som e-post, telefon, fødselsnummer og saksnummer før du publiserer." };
  if (/\b(?:jeg|vi)\s+(?:skal|kommer til å)\s+(?:drepe|skade)\s+(?:deg|dere|ham|henne)\b/iu.test(text) || /\bdu\s+(?:burde|fortjener å)\s+(?:dø|bli skadet)\b/iu.test(text)) {
    return { decision: "block", reason: "Trusler kan ikke publiseres i forumet." };
  }
  if (/\b(?:din|du er(?: en)?)\s+(?:idiot|taper|ekkel|ubrukelig|dum)\b|\bhold kjeft\b/iu.test(text)) {
    return { decision: "review", reason: "Formuleringen trenger en vurdering fra en moderator." };
  }
  if ((text.match(/https?:\/\//giu) || []).length > 3 || /(.)\1{8,}/u.test(text)) {
    return { decision: "review", reason: "Teksten kan ligne spam og er sendt til moderering." };
  }
  return { decision: "allow", reason: "Ingen av forumets innholdsregler ble utløst." };
}

module.exports = { moderateContent };
