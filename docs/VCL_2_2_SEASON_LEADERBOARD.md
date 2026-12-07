# VCL 2.2 · Sæsonrangliste

Ranglisten på websitet åbner på **26/27**. Sæsonvælgeren viser også slutstillingen for **25/26**. Det nye læse-endpoint er `public_vcl_season_leaderboard_view`, filtreret på `season_id`. Spillerprofiler, kontosiden og klienter på `public_vcl_leaderboard_view` får fortsat den samlede stilling. Der ligger ingen iOS-kode i dette repo.

## Supabase før manuel Netlify-upload

1. Kør `supabase/tools/season_leaderboard_audit.sql` i Supabase SQL Editor med adgang til hele pointbogen. Bekræft, at 25/26 er færdigafregnet. Undersøg manglende startdatoer, uafregnede turneringsposteringer og turneringsreferencer uden match. Bekræft, at de eksisterende totaler består af 25/26 og eventuel 26/27-aktivitet, som modellen kan opgøre. Andre sæsoner, modstridende importer eller manuelle posteringer, hvor sæsonerne overlapper, kræver en eksplicit dataafstemning før aktivering.
2. Kør `supabase/migrations/20261207120000_season_leaderboard.sql`. Den tilføjer sæsonobjekterne. Pointbogen, spillertotalerne og afregningsfunktionen bevares.
3. Kør `supabase/tools/activate_season_leaderboard.sql` før første 26/27-turnering og før første 26/27-pointpostering. Scriptet er klar til brug uden officielle datoer. Selve aktiveringen er skæringspunktet, og sæsonen får ingen slutdato, før VCL fastlægger den. Hvis 26/27 allerede har fået point, skal fordelingen afstemmes før aktivering.
4. Afprøv den udfyldte aktivering med `rollback;` i stedet for den sidste `commit;`. Sammenlign fordelingen med den godkendte 25/26-slutstilling og de afregnede 26/27-resultater, også per spiller ved tvivl. Tilføj eventuelt nedenstående forespørgsel lige før `rollback;`. Kør derefter aktiveringen med `commit;`. Scriptet afviser en gentagelse, så arkivet ikke overskrives. Kør aktiveringen på et tidspunkt uden samtidig historisk import eller afregning af 25/26.

   ```sql
   select season_id, leaderboard_rank, alias, points,
          championship_wins, contender_wins, academy_wins
   from public.public_vcl_season_leaderboard_view
   order by season_id, leaderboard_rank;
   ```

5. Kør `supabase/migrations/20261207130000_include_zero_point_season_players.sql`. Det viser alle offentlige spillere i 26/27. Spillere uden sæsonpoint vises med 0 point, og spillere med lige mange point sorteres efter alias. Har du allerede aktiveret 26/27, skal du kun køre denne migration.
6. Åbn websitet fra en lokal HTTP-server. Kontrollér som udlogget bruger, at 26/27 vælges ved åbning, at 25/26 viser den godkendte slutstilling, og at skift tilbage til 26/27 virker. Upload derefter den lokalt afprøvede hjemmeside manuelt via Netlify.

25/26 gemmes som de samlede offentlige point og sejre ved aktivering fratrukket de allerede registrerede 26/27-point og -sejre. Det medtager de importerede historiske tal, som ikke nødvendigvis har et turneringsresultat i den nuværende afregningsmodel. Arkivet gemmer alias og holdoplysninger fra aktiveringstidspunktet. Et allerede gennemført historisk holdskifte kan derfor kun rekonstrueres med en særskilt datakilde.

Sæsonens turneringspoint bruger posteringer med den kanoniske `tournament:<uuid>`-reference. Både point og sejre følger den afregnede turnerings startdato, også ved senere afregning. Undgå at ændre dato eller serie på en afregnet turnering uden at kontrollere sæsonranglisten. Øvrige point følger posteringstidspunktet fra den godkendte grænse.

## Lokale tests

```powershell
node tools/vcl-static-audit.mjs
node --test tools/vcl-season-frontend.test.mjs tools/vcl-roster-blockers.test.mjs

$testDir = Join-Path $env:TEMP 'vcl-season-sql-test'
npm.cmd install --prefix $testDir --no-audit --no-fund @electric-sql/pglite
$env:VCL_PGLITE_MODULE = Join-Path $testDir 'node_modules/@electric-sql/pglite'
node --test tools/vcl-season-database.test.mjs
```

Databasetesten bruger en lokal PostgreSQL-testdatabase med relevante tabeller og Supabase-roller. Den kan køres uden forbindelse til VCLs Supabase-projekt.
