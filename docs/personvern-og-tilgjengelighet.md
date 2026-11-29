# Personvern og universell utforming – lanseringskrav

Status: utviklingsgren. Dette er ikke en GDPR- eller WCAG-sertifisering.

## Implementert i verktøysiden
- Ingen konto, eksterne skript, analyse, API-kall eller lokal lagring av skjemadata.
- Brukerstyrt kopiering/nedlasting; generisk kalendertekst uten helse- eller inntektsdata.
- Semantiske overskrifter, landemerker, hoppelenke, feltetiketter, fieldset/legend, statusmeldinger, tastaturfokus og responsiv layout. WCAG 2.2 AA er utviklingsmål; norsk lovs relevante minstekrav må vurderes separat.
- Beregning er veiledende og ikke automatisert vedtak. Satser er årsfestet, og NAVs kilder er tilgjengelige.

## Obligatorisk før offentlig lansering av fellesskapet
- Avklar behandlingsansvarlig og kontaktpunkt, behandlingsgrunnlag (GDPR art. 6), særskilt grunnlag for helseopplysninger (art. 9), formål og nødvendighet. Ikke anta at pseudonym eller publisering fritar fra GDPR.
- Gjennomfør DPIA-vurdering (art. 35) og risikovurdering. Dokumenter databehandleravtaler, underleverandører, overføringsgrunnlag, lagringstid, sletting og sikkerhetsbrudd (art. 28, 32–34).
- Gjør foruminnsyn, retting, sletting, eksport og tilbaketrekking tilgjengelig. Ikke tillat uredigerte vedtak eller identifiserende tredjepartsdata. Bruk manuell moderering og rapportering; ikke aktiver ekstern KI-moderering før grunnlag og avtaler er avklart.
- Gjennomgå eksisterende OAuth, Supabase/RLS, adminrettigheter, cookies, loggføring og tilgangskontroll. Unngå offentlige demo-innlegg som fremstår ekte. Bruk separat testmiljø med fiktive data.
- Test tastatur (inkl. dialoger), TalkBack, VoiceOver/NVDA, 200–400 % zoom, reflow ved 320 CSS px, kontrast, statusmeldinger og feilhåndtering. Kjør automatisert axe-test og dokumenter manuelle funn. Rett blokkere før lansering. Tilby tydelig kontaktvei for tilgjengelighetsproblemer.

## Kilder
- https://www.datatilsynet.no/rettigheter-og-plikter/virksomhetenes-plikter/innebygd-personvern-og-personvern-som-standard/hva-er-innebygd-personvern/
- https://www.datatilsynet.no/rettigheter-og-plikter/virksomhetenes-plikter/programvareutvikling-med-innebygd-personvern/krav/
- https://www.uutilsynet.no/
- https://www.w3.org/TR/WCAG22/
