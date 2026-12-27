# Chinese Reader

An offline reader for Chinese learners. Paste a text, tap any word for its dictionary entry, toggle pinyin, and build a list of known words whose pinyin hides itself.

It's a static web app with no build step and no server code. Open it once from its web address in Safari, then use Share › Add to Home Screen (iPhone/iPad) or File › Add to Dock (Mac). After that it runs fully offline.

## Using it

- **Tap a word** to look it up. Tap the same word again to step down to the smaller words inside it.
- **Audio:** tapping a word says it, and so does each step down. Tap the large word in its entry to hear it again. On flashcards, Show answer says the word and tapping it repeats it. The **Speak words** switch in Settings turns the automatic part off. The voice is the device's own Mandarin voice. If an iPhone reads in Cantonese, check the Siri language and Settings › Accessibility › Spoken Content › Voices › Chinese.
- **Names** of people are kept together and labeled Name. The app looks for a surname plus one or two characters that come up again or sit beside a title (先生, 记者), and for foreign names by the characters they're spelled with (哈利·波特). It will miss some and get some wrong: use **Mark as name** or **Not a name** in the entry, and the whole text follows. Names don't go into Lookups or flashcards.
- **Long-press a word**, or tap ✓ in its entry, to mark it known. Its pinyin hides even when pinyin is on.
- Looking up a known word brings its pinyin back. After lookups on three separate readings, it drops off the known list.
- **拼** toggles pinyin. **译** switches to selection mode: tap a sentence to select it (tap again for the whole paragraph), then choose Translate from the system menu.
- **Bookmark:** tap the left margin beside a paragraph to bookmark it. The text reopens there. Tap the margin again to remove it. Without a bookmark, a text reopens where you left off.
- **Folders:** the folder button on the main screen makes a folder. The ⋯ button on a text lets you edit its title and body, or move it to a folder. Deleting a folder keeps its texts.
- **Lookups** (list button, next to settings): every word you look up, with how many times. A word is counted once each time you open its entry, and each smaller word you step down to is counted too. Opened from a text, the page starts with that text's words; switch to **All** for everything. Review follows the switch. A word's entry there also says when it was last reviewed and when it's due.
- **Flashcards:** every lookup is a card, with Traditional and Simplified on the front and pinyin and English on the back. Answer Again, Hard, Good or Easy (keys 1 to 4; Space shows the answer). Again brings the word back later in the same quiz; the other three finish it. Each button shows how long until the word is due again. **Undo** (or Z) takes back the last answer.
  - After 10 different lookups in a text, a bar offers to quiz you on them. Change the number, or turn it off, in Settings.
  - The cards button in a text quizzes every word you've looked up that appears in it.
  - **Review** on the Lookups page covers words that are due, plus up to 20 that have never been quizzed.
  - Scheduling uses FSRS. Only your first answer for a word in each quiz changes its schedule.
- **Export vocab list to Anki** (Settings): a text file with the fields Character (Traditional), Character (Simplified), Pinyin and English. When importing, choose your note type and check that Existing notes is set to Preserve, so notes you already have aren't changed.
- Settings (gear): light/dark, text size, line spacing, 简/繁, underlining of multi-character words, the quiz prompt, Export vocab list to Anki, and Export/Import under Profile sync. Export saves one backup file with known words, lookups, card progress, texts, folders, bookmarks and deletions.

## Moving between devices

Export on one device, then import that file on the other. Import merges, and the newer change wins: edits, bookmarks, reading positions, folder moves, known words and deletions all carry over. A text's title and body, bookmark, position and folder are compared separately, so moving it on one device and editing it on the other keeps both changes. To make both devices match, do it once in each direction.

If the file has a text you deleted on this device, it stays deleted, and the message after importing offers Restore. Changes made before this was added (Dec. 2026) have no recorded time, so an older backup can add things but never replaces or deletes what's there.

Everything is stored on the device only. Settings aren't part of the export.

## Updating

Bump `VERSION` in `sw.js` whenever any file changes, or installed copies will keep serving the old cache.

## Credits

- Dictionary: [CC-CEDICT](https://cc-cedict.org/wiki/), licensed CC BY-SA 4.0, via the [cedict-json](https://github.com/matt-tingen/cedict-json) package (Dec. 2025 data). See `data/CEDICT-LICENSE.txt`.
- Scheduling: [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.1, MIT License, unmodified. See `vendor/TS-FSRS-LICENSE.txt`.
- Fonts: Source Serif 4 and Source Sans 3 by Adobe, SIL Open Font License 1.1.
