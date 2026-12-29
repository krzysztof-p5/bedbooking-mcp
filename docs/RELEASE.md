# Wydania: npm i rejestr MCP

Każde wydanie trafia do dwóch miejsc:

- **npm** (`bedbooking-mcp`): z niego klienci uruchamiają serwer przez `npx bedbooking-mcp@<wersja>`;
- **oficjalny rejestr MCP** (`io.github.krzysztof-p5/bedbooking-mcp`, <https://registry.modelcontextprotocol.io>):
  z niego korzystają katalogi serwerów MCP (m.in. GitHub MCP Registry i VS Code). Dzięki temu serwer da się
  znaleźć po haśle „BedBooking MCP”.

Opis dla rejestru jest w `server.json`. Rejestr sprawdza, czy pakiet w npm należy do nas: pole `mcpName`
w `package.json` musi być równe `name` w `server.json`. Spójność obu plików (nazwy, wersje, zmienne
środowiskowe obsługiwane przez kod) sprawdza `test/registry-manifest.test.ts`.

## Jednorazowe przygotowanie

1. Repozytorium musi być publiczne. Wcześniej sprawdź historię gita: nie może w niej być sekretów ani danych
   z konta BedBooking (SECURITY.md).
2. Konto npm z włączonym 2FA.
3. **Pierwsza publikacja ręcznie.** Zaufanego wydawcę (trusted publisher) w npm można ustawić dopiero dla
   istniejącego pakietu. Dlatego pierwszą wersję publikuje się z własnego komputera, z czystej kopii na tagu
   wydania:

   ```sh
   git checkout v<wersja>
   npm ci && npm run check
   node scripts/check-release.mjs v<wersja>
   npm publish --access public          # npm poprosi o kod 2FA
   ```

   Do rejestru MCP pierwszą wersję również wysyła się ręcznie. Narzędzie `mcp-publisher` pobierz z
   <https://github.com/modelcontextprotocol/registry/releases>, a potem uruchom:

   ```sh
   mcp-publisher login github           # logowanie w przeglądarce kontem właściciela repozytorium
   mcp-publisher publish
   ```

4. W ustawieniach pakietu na npmjs.com (*Settings → Trusted publishing*) dodaj GitHub Actions: repozytorium
   `krzysztof-p5/bedbooking-mcp`, workflow `release.yml`, środowisko `release`. Następnie w *Publishing
   access* wybierz opcję wymagającą 2FA i blokującą tokeny. Od tej chwili publikować może tylko workflow.
5. Opcjonalnie: w GitHubie (*Settings → Environments → release*) dodaj wymaganą akceptację. Wtedy każde
   wydanie czeka na Twoje zatwierdzenie.

## Kolejne wydania

1. Podnieś wersję w trzech miejscach: `package.json` (`npm version <wersja> --no-git-tag-version`, co zmienia
   też `package-lock.json`), `version` oraz `packages[0].version` w `server.json`. Zmień też wersję w instrukcjach
   dla użytkownika (`bedbooking-mcp@<wersja>` w README i INSTALL, `--branch v<wersja>` w DEPLOY — obie wersje
   językowe; lista plików: `PINNED_DOCS` w `scripts/check-release.mjs`). Uzupełnij `CHANGELOG.md`.
2. `npm run check`, commit, PR, scalenie.
3. Utwórz tag na `main` i wypchnij go: `git tag v<wersja> && git push origin v<wersja>`.

Workflow [`release.yml`](../.github/workflows/release.yml) wykonuje kolejno:

1. sprawdza, czy tag zgadza się z `package.json` i `server.json` (`scripts/check-release.mjs`);
2. uruchamia `npm run check` i `npm audit`;
3. publikuje w npm z atestacją pochodzenia (provenance), przez OIDC, bez tokenu;
4. pobiera `mcp-publisher` i weryfikuje jego podpis (cosign);
5. czeka, aż wersja pojawi się w npm;
6. publikuje `server.json` w rejestrze, logując się przez OIDC (`login github-oidc`).

Wersji raz opublikowanej w npm nie da się użyć ponownie. Jeśli workflow padnie po kroku npm, popraw przyczynę
i uruchom go ponownie (*Re-run jobs*): krok npm pominie wersję, która już jest w npm.

## Poza rejestrem

Katalogi społecznościowe, w których warto zgłosić serwer po upublicznieniu (ręcznie, raz):

- `punkpeye/awesome-mcp-servers` na GitHubie: PR z wpisem;
- Smithery, Glama, PulseMCP, mcp.so: zwykle same znajdują publiczne repozytoria, część ma formularz zgłoszenia.

Pomagają też tematy repozytorium na GitHubie: `mcp`, `mcp-server`, `model-context-protocol`, `bedbooking`, `hotel`,
`pms`.
