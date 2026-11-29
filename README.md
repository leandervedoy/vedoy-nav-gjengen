# NAV-gjengen

> Det skal ikke kreve overskudd å få hjelp når man ikke har overskudd.

NAV-gjengen er et uavhengig, ideelt samfunnsprosjekt fra Vedøy. Vi vil gjøre det enklere å være NAV-bruker, forstå egne rettigheter og finne veien til hjelp. Prosjektet har ikke profitt som mål og er ikke en offisiell tjeneste fra NAV.

## Samfunnsoppdrag

Vi vil redusere avstanden mellom rettighetene mennesker har på papiret og hjelpen de faktisk får. Der systemet er vanskelig å forstå, skal vi gjøre informasjonen tilgjengelig. Der frister og dokumentasjon skaper stress, skal vi gjøre oppgavene enklere. Der mennesker føler seg alene, skal vi bygge fellesskap.

## Erfaringsbanken

Et sted der mennesker hjelper mennesker ved å dele hva de har opplevd, hva de søkte om, hva som hjalp, og hva de skulle ønske de visste tidligere.

- **Dette hjalp meg:** konkrete råd og erfaringer med søknader og dokumentasjon.
- **Dette visste jeg ikke:** støtteordninger og rettigheter, med lenker til etterprøvbare kilder.
- **Fra avslag til innvilgelse:** erfaringer med vedtak, klager og ny behandling.
- **Jeg trenger hjelp:** spørsmål og støtte fra fellesskapet.

Reaksjonen «Dette hjalp meg» skal løfte frem nyttige bidrag, ikke skape en konkurranse om popularitet. Personlige erfaringer er ikke juridiske fasitsvar. Offisielle regler skal merkes med kilde og dato, og usikkerhet skal synliggjøres.

## Grunnprinsipper

- Gratis tilgang for alle, uten betalingsmur eller reklame.
- Ingen salg av personopplysninger.
- Ingen følgertall eller popularitetskonkurranser som mål.
- Respekt, tilgjengelighet, personvern og tydelig moderering.
- Mulighet for pseudonym publisering; aldri lov full anonymitet dersom konto-ID beholdes.
- Ikke publiser uredigerte vedtak, fødselsnummer, kontonummer, navn på saksbehandlere eller andre identifiserende opplysninger om tredjepersoner.
- Politisk uavhengighet og etterprøvbare rettskilder.

## Videre utvikling (planlagt)

| Funksjon | Formål |
| --- | --- |
| Rettighetsfinner | Oppdage relevante støtteordninger med offisielle kilder. |
| Stønadskalkulator | Gi veiledende beregninger, ikke løfter om innvilgelse. |
| Søknads- og klageassistent | Gjøre dokumentasjon, søknader og klager lettere å forstå og utforme. |
| Vedtakstolkning | Forklare vedtak og beregninger med personvern som premiss. |
| Meldekortassistent | Fristvarsler, registrering av relevante opplysninger og klargjøring med brukerkontroll. |
| Erfaringsbank | Strukturere nyttige erfaringer og gjøre dem søkbare og tilgjengelige. |

Meldekortassistenten skal ikke sende inn opplysninger uten brukerens uttrykkelige godkjenning og en autorisert integrasjon med NAV. Ingen lagring av BankID-hemmeligheter eller omgåelse av innlogging. Inntil en slik integrasjon er avklart, skal assistenten henvise til NAVs offisielle innsending.

Suksess måles i hvor mange som finner relevant informasjon, opplever mindre belastning og får hjelp av fellesskapet, ikke i omsetning. Eventuelle driftsbidrag skal ikke gi særrettigheter til grunnleggende funksjoner.

## Offisielle kilder

- [NAV – ytelser og tjenester](https://www.nav.no/)
- [NAV – økonomisk sosialhjelp](https://www.nav.no/okonomisk-sosialhjelp)
- [NAV – meldekort](https://www.nav.no/send-meldekort)
- [Lovdata – sosialtjenesteloven](https://lovdata.no/lov/2009-12-18-131)

NAV-gjengen erstatter ikke NAVs individuelle vurderinger eller kvalifisert juridisk rådgivning.

## Teknisk status og oppsett

Et responsivt forum om ytelser og rettigheter med Supabase-database, Vedøy OAuth og en lokal demo-reserve. `tailwind.css` gir Tailwind-laget og de rolige motion-animasjonene.

## Dette virker i demoen

- Filtrer innlegg på ytelse og sorter på nyeste eller mest hjelpsomme.
- Opprett innlegg med overskrift, tekst og påkrevd tema.
- Trykk «Hjalp meg», åpne kommentarfelt og legg til kommentarer.
- Mobilvennlig layout og synlig ansvarsfraskrivelse.

Når servervariablene og skjemaet er konfigurert, lagres innlegg, kommentarer og «Hjalp meg»-stemmer i Supabase. Uten databaseforbindelse viser forsiden lokale demo-innlegg.

## Vedøy-konto og samtykke

NAV-gjengen bruker Supabase-prosjektet **Vedoy** som OAuth 2.1-leverandør. Sett `VEDOY_OAUTH_ISSUER`, `VEDOY_OAUTH_CLIENT_ID`, `APP_URL` og en tilfeldig `NAV_GJENGEN_SESSION_SECRET` på serveren. Flyten bruker Authorization Code med PKCE, og callbacken henter identiteten fra Supabase sitt UserInfo-endepunkt. Passord og tilgangstoken lagres aldri i NAV-gjengens nettleserkode eller sesjonscookie.

Frontend-konfigurasjonen ligger i `vedoy-oauth-config.js`; den peker kun til NAV-gjengens server-side `/api/auth-start` og inneholder ingen hemmeligheter.

Vilkårene i `vilkar.html` er et utkast. Fyll ut juridisk virksomhetsnavn, kontaktadresse, databehandlere og lagringstider, og få teksten kvalitetssikret før lansering.

## Supabase på Vercel

Legg inn `SUPABASE_URL` og `SUPABASE_PUBLISHABLE_KEY` i Vercel for Production. Ikke legg `SUPABASE_SERVICE_ROLE_KEY` i klientkode eller i en `NEXT_PUBLIC_`-variabel. Kjør først `supabase/schema.sql` i Supabase SQL Editor, ellers bruker forsiden demo-innlegg. `GET /api/health` viser bare om nødvendig offentlig Supabase-konfigurasjon finnes; den viser aldri nøkkelverdier.

## Anonym visning og Vedi-moderering

Innloggede brukere kan publisere med visningsnavnet «Anonym bruker». Konto-ID beholdes internt; dette er pseudonym publisering, ikke full anonymitet overfor tjenesten. `POST /api/moderate` kjører alltid et lokalt sikkerhetsfilter. Sett `VEDI_MODERATION_URL` og eventuelt `VEDI_API_KEY` server-side i Vercel for å aktivere Vedi som et ekstra vurderingslag. Før aktivering må Vedis databehandling, lagring, modelltrening, databehandleravtale og klagekanal dokumenteres.

Vedi finnes også som en egen systemaktør i `forum_actors`. Innlegg fra denne aktøren merkes alltid «KI» i feeden og er ikke knyttet til en menneskelig Supabase Auth-konto. Administratorsiden ligger på `/admin.html`. Knappen publiserer ett forhåndsskrevet, kvalitetssikret Vedi-innlegg i valgt kategori per trykk. Den tar ikke imot fri KI-generert tekst fra nettleseren.

## NAV-gjengen-administrator

Administratorrettigheter ligger bare i `public.nav_gjengen_roles`. Tabellen er navngitt for denne appen, har RLS aktivert og nekter all tilgang for `anon` og `authenticated`; bare NAV-gjengens serverkode med Supabase secret/service-role-nøkkel leser den. Andre Vedøy-apper skal ikke bruke tabellen som sin rollemodell. Merk at alle apper som deler samme Supabase secret/service-role-nøkkel teknisk har databaseomfattende servertilgang. Full kryptografisk isolasjon krever en egen Supabase-instans eller egne begrensede databaselegitimasjoner per app.

Når en innlogget bruker har rollen `admin`, vises adminmodus på forsiden. Der kan administratoren redigere, skjule, publisere på nytt eller slette innlegg. Sletting krever en ekstra bekreftelse i nettleseren. Skjulte innlegg, tilhørende kommentarer og stemmer er sperret fra den offentlige Data API-en med RLS.

## Anbefalt Supabase-backend

Bruk **Supabase Auth** med anonyme eller e-postbaserte kontoer, og lagre bare et valgt brukernavn i en offentlig profil. Ikke legg inn service-role-nøkler i frontend.

```sql
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null unique check (char_length(username) between 3 and 30),
  created_at timestamptz not null default now()
);

create table posts (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  category text not null check (category in ('AAP','Uføretrygd','Sykepenger','Dagpenger','Sosialhjelp','Tilleggsstønader','Bostøtte')),
  title text not null check (char_length(title) between 3 and 110),
  content text not null check (char_length(content) between 3 and 1200),
  created_at timestamptz not null default now()
);

create table comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references posts(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 500),
  created_at timestamptz not null default now()
);

create table post_upvotes (
  post_id bigint references posts(id) on delete cascade,
  user_id uuid references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
```

Aktiver Row Level Security (RLS): alle kan lese `posts` og `comments`; kun innlogget bruker kan opprette egne innlegg/kommentarer; kun eieren kan endre eller slette sitt innhold. Tell likes med `post_upvotes` i stedet for et redigerbart `upvotes`-felt. Legg inn rapportering, modereringskø, hastighetsbegrensning og server-side innholdsfiltrering før lansering.

For anbefalt innhold bør relevans, oppdaterte kilder og «Hjalp meg»-reaksjoner prioriteres fremfor antall kommentarer eller popularitet. Temaer som brukeren ønsker å følge, kan ligge i en tabell `user_topics(user_id, category, primary key(user_id, category))`.
