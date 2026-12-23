# Vaultbound: changes per version

Version = 1.0.<GitHub build number + 100> (1.0.1 and 1.0.2 were built in the Claude-HQ repo).

## Things to keep stable
- Package `com.agemaguro.vaultbound` and `debug.keystore`: changing either means a new build won't install over the old one.
- Release tag `vaultbound-latest` with `Vaultbound.apk` and `version.txt`: and `Vaultbound-PC.exe` and `version-pc.txt`: installed apps look there for updates.
- `save.json` fields and the note layout (`Story.md` with `type: story` marks a story folder).

## 1.0.102 (2026-12-23)
- New Windows PC app, `Vaultbound-PC.exe`: same stories and screens, reading an Obsidian vault folder on the PC. Has its own updates. Enter sends your action, Shift+Enter makes a new line, Ctrl and +/- change the text size, F11 is full screen.
- Characters or places with names Windows can't store (such as "Con") are saved with a trailing underscore.

## 1.0.101 (2026-12-23)
- Checks for a new version each time the app opens and offers to install it. Settings has a "Check for updates" button.
- Moved to its own public repo.

## 1.0.2 (2026-12-23)
- Dice rolls are now a per-story option, off by default: on the "Before it begins" page and in the story menu. With dice off, Claude decides how risky actions turn out. Stories from 1.0.1 open with dice off.
- Fixed the word "null" under Continue on the first question.

## 1.0.1 (2026-12-23) - first version
- Setup: choose the vault folder, save a Claude API key.
- New story: five questions (the last four written from your answers), tone, death rule, hero name.
- Play by picking a choice or typing anything. d20 checks with stats and talents, hero sheet, levels.
- Notes for people, places, factions, items, lore and quests, plus chapters and a chronicle, saved in the vault.
- Take back the last turn. Page color follows the time of day in the story.
