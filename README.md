# NAV-gjengen

Et uavhengig norsk erfaringsfellesskap fra Vedøy, med en rettighetshjelper som
behandler svar, innlimte brev og søknadsutkast lokalt i nettleseren.

## Funksjoner

- Pseudonyme kontoer med scrypt-passord, engangsvisning av gjenopprettingsnøkkel,
  HttpOnly-sesjoner og kontroll av Origin/CSRF for alle skrivehandlinger.
- Innlegg, anonyme svar, nøstede samtaler, redigering, sletting, «Hjalp meg»,
  lagring, søk, delingslenker og sider med flere innlegg.
- Modereringskø for nye bidrag, rapportering, administrasjon, blokkering,
  serverkontroll av innhold og vedvarende hastighetsbegrensning.
- Varsler i appen, eksport av egne data, passordendring og kontosletting.
- «For deg» sorterer etter temaer brukeren uttrykkelig velger og samtykker til.
  Ingen lesetidssporing eller utledning av helse/økonomi fra atferd.
- Rettighetshjelper med ti kildebelagte ordninger/tjenester, dokumentliste,
  regelbasert brevoversikt og redigerbart søknadsutkast. Ingen automatisk
  søknadsinnsending, individuell rettighetsavgjørelse eller ekstern KI.
- Tilgjengelig, responsiv norsk nettside og installasjonsmanifest.

## Drift

Den nye Vercel-adressen er **https://nav-gjengen-two.vercel.app** i prosjektet
`nav-gjengen`, team `vedoystudio`. Hemmelige miljøvariabler må være konfigurert
før forumkontoer og lagring kan fungere. Den lokale rettighetshjelperen krever
ikke database eller konto. Feil i lagring blir aldri presentert som vellykket
lagring eller skjult bak oppdiktede demo-innlegg.

**Supabase er planlagt som hoveddatabase; Neon er aktiv reserve.** Supabase-
prosjektet var pauset under denne leveransen og kunne ikke leses. Ingen gamle
Supabase-rader er hentet eller importert. En kontrollert, idempotent import og
verifisert tilbakeflytting er implementert i `infra/`; se
[database- og gjenopprettingsveiledningen](infra/DATABASE.md).

Det er én valgt skriver om gangen. Systemet bytter ikke blindt til en utdatert
kopi ved nettverksfeil. Neon ligger i Frankfurt, med begrenset applikasjonsrolle
og 24 timers gjenopprettingshistorikk. Tilstanden bruker atomisk revisjonskontroll.
V1 er avgrenset til 15 MiB applikasjonstilstand; del opp i indekserte tabeller ved
større bruk. Dette er ikke en påstand om ubegrenset skala eller juridisk sertifisering.

## Oppsett

Kjør Node.js 24 og `npm ci --ignore-scripts`. Konfigurer servervariablene fra
`.env.example` som hemmelige variabler hos verten, aldri i klientkoden.

```sh
npm test
npm run build
node --env-file=.env scripts/dev.js
```

`build` kopierer bare en eksplisitt liste offentlige filer til `public/`.
Serverkode, SQL, importer, tester og hemmeligheter er ikke statiske webfiler.
To Vercel-funksjoner: `/api/community` og `/api/health`. De gamle rå API-rutene
og den gamle, ukonfigurerte OAuth-flyten er fjernet fra utrullingen.

Vedøy OAuth kan integreres igjen når den er tilgjengelig; eksisterende brukere
må kobles med bekreftet identitet. Importerte gamle profiler får aldri et
nytt passord, offentlige administratorrettigheter eller kontoer tildelt på
bakgrunn av et likt brukernavn alene.

## Første administrator

Eier bruker en privat engangslenke `/#owner=...`, oppretter eller logger inn på
en konto og aktiverer rollen. Nettleseren fjerner fragmentet før videre kall.
Bare SHA-256-hashen ligger i miljøvariabelen `NAV_ADMIN_CLAIM_HASH`; engangsnøkkelen
skal aldri legges i kode, offentlige dokumenter, logger eller issues. Den første
vanlige registreringen blir aldri administrator. Videre roller administreres
av en eksisterende administrator i modereringspanelet.

## Tester og personvern

Testene dekker anonymitet, tilgangsgrenser, CSRF, modereringskø, gjenoppretting,
sletting, idempotens, samtidige endringer, samtykke, ratebegrensning, trygg import,
slettehistorikk ved ny import og kontrollert bytte mellom databaser. Rettighets-
testene kontrollerer blant annet at en nektelse i et vedtak ikke blir et ja.

Brev og svar i rettighetshjelperen lastes ikke opp og lagres ikke i nettleserens
lagringsområder. Appen bruker ikke sporing eller ekstern innholdsmoderering.
Se [vilkår og personvern](vilkar.html) for faktiske lagringstider og kontakt.
