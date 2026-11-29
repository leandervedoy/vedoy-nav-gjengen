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
`nav-gjengen`, team `vedoystudio`. Produksjonen krever en Shield-kryptert
konfigurasjon før forumkontoer og lagring kan fungere. Den lokale rettighetshjelperen krever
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

Kjør Node.js 24 og `npm ci --ignore-scripts`. `.env.example` skiller lokale
utviklingsverdier fra produksjonens krypterte konfigurasjon. Alle hemmeligheter
er servervariabler, aldri klientkode.

```sh
npm test
npm run build
node --env-file=.env scripts/dev.js
```

### Vedoy Shield for produksjonsnøkler

Den nye, avgrensede **Shield Secrets v1**-modulen bruker Node/OpenSSLs
AES-256-GCM med en separat tilfeldig 256-bits nøkkel, fersk 96-bits nonce og
128-bits autentiseringstagg. Den bruker et eget format; den er ikke Shield
VSPE-transport eller Rust-modulens snapshotformat. Kildeversjon, lisens og
integrasjonsdetaljer ligger i [Shield-dokumentasjonen](server/vendor/vedoy-shield/SOURCE.md).

Pakk Neon-tilkoblingen, sesjonshemmeligheten og eierinvitasjonens hash før
opplasting. Kommandoen skriver en privat fil med modus 0600 og overskriver
ikke en eksisterende fil:

```sh
node --env-file=.env infra/seal-config.cjs --out ../nav-shield-private.json --kid nav-prod-2026-11
```

Legg filens `VEDOY_SHIELD_SECRETS` og `VEDOY_SHIELD_KEYS` i prosjektet som
**Secret**-variabler, bare for **Production**. Vanlige innstillinger som
`APP_URL` og `NAV_GJENGEN_ACTIVE_STORE` settes separat. Ikke last opp de
opprinnelige, ukrypterte hemmelighetene i tillegg. Den private filen skal
aldri legges i Git eller deles som en offentlig byggeartefakt.

Serveren åpner konvolutten først under kjøring. Manipulert innhold, feil
nøkkel eller feil miljø gir 503; Vercel-kjøringer går aldri tilbake til rå
hemmeligheter. Konteksten binder konvolutten til NAV-gjengen og produksjon.
Shield-nøkkelen kan roteres uten å endre sesjonshemmeligheten; behold gamle
nøkler til konvoluttene som skal brukes er pakket om.

Dette beskytter serverkonfigurasjonen. Vercel-kjøremiljøet trenger fortsatt
dekrypteringsnøkkelen for å kjøre appen, og løsningen er ikke ende-til-ende-
kryptering eller en ekstern sikkerhetsrevisjon. Forumradene er ikke
applikasjonskryptert med Shield som følge av denne endringen.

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
Bare SHA-256-hashen pakkes som `NAV_ADMIN_CLAIM_HASH` i Shield-konvolutten; engangsnøkkelen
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
