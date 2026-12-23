# Vaultbound (working title)

Fantasy story game for Android and Windows. Five questions become a setting, Claude tells the story, and everything it needs to remember is kept as linked notes in an Obsidian vault.

- Install: https://github.com/AgeMaguro/Vaultbound/releases/download/vaultbound-latest/Vaultbound.apk
- Windows PC: https://github.com/AgeMaguro/Vaultbound/releases/download/vaultbound-latest/Vaultbound-PC.exe (one file, no install; not signed, so Windows may warn: More info, then Run anyway)
- Built by `.github/workflows/apk.yml` on every push that changes `app/` or `pc/`. The release also holds `version.txt` (phone) and `version-pc.txt` (PC, with the exe's SHA-256), which the apps check for updates.
- Changes: `CHANGELOG.md`.
- You need your own Claude API key. It is stored encrypted on the phone. Never put a key in this repo.

## Files
- `app/src/main/assets/engine.js`: dice, reading/writing notes, picking which notes to remember, requests to Claude. No screen code.
- `app/src/main/assets/app.js`, `style.css`, `index.html`: the screens.
- `app/src/main/java/.../MainActivity.java`: shows the page and answers its requests.
- `VaultFiles.java` (vault folder), `KeyStoreBox.java` (encrypted API key), `ClaudeClient.java` (Claude API, streaming), `Updater.java` (in-app updates).

### Windows (`pc/`, Electron)
- Uses the same page: `npm run page` copies `app/src/main/assets` to `pc/page`. Edit the page only in `app/src/main/assets`.
- `main.js` (window and requests), `preload.js` (bridge), `vault.js` (vault folder), `claude.js` (Claude API), `updater.js`.
- Settings and the encrypted key: `%APPDATA%\Vaultbound\vaultbound.json`.
- Run it: `cd pc`, `npm ci`, `npm start`. Build: `npm run dist`.

## Tests
- `cd pc && npm test`, and `node tests/app_check.js <screenshot folder>` for the real desktop app (needs playwright-core)
- `node --test tests/engine.test.js`
- `python3 tests/ui_check.py <screenshot folder>` (Playwright; pretend phone and pretend Claude replies from `tests/fixtures.js`)
