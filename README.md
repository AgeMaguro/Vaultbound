# Vaultbound (working title)

Android fantasy story game. Five questions become a setting, Claude tells the story, and everything it needs to remember is kept as linked notes in an Obsidian vault.

- Install: https://github.com/AgeMaguro/Vaultbound/releases/download/vaultbound-latest/Vaultbound.apk
- Built by `.github/workflows/apk.yml` on every push that changes `app/`. The release also holds `version.txt`, which the app checks for updates.
- Changes: `CHANGELOG.md`.
- You need your own Claude API key. It is stored encrypted on the phone. Never put a key in this repo.

## Files
- `app/src/main/assets/engine.js`: dice, reading/writing notes, picking which notes to remember, requests to Claude. No screen code.
- `app/src/main/assets/app.js`, `style.css`, `index.html`: the screens.
- `app/src/main/java/.../MainActivity.java`: shows the page and answers its requests.
- `VaultFiles.java` (vault folder), `KeyStoreBox.java` (encrypted API key), `ClaudeClient.java` (Claude API, streaming), `Updater.java` (in-app updates).

## Tests
- `node --test tests/engine.test.js`
- `python3 tests/ui_check.py <screenshot folder>` (Playwright; pretend phone and pretend Claude replies from `tests/fixtures.js`)
