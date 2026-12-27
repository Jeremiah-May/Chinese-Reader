# Chinese Reader

An offline reader for Chinese learners. Paste a text, tap any word for its dictionary entry, toggle pinyin, and build a list of known words whose pinyin hides itself.

It's a static web app with no build step and no server code. Open it once from its web address in Safari, then use Share › Add to Home Screen (iPhone/iPad) or File › Add to Dock (Mac). After that it runs fully offline.

## Using it

- **Tap a word** to look it up. Tap the same word again to step down to the smaller words inside it.
- **Long-press a word**, or tap ✓ in its entry, to mark it known. Its pinyin hides even when pinyin is on.
- Looking up a known word brings its pinyin back. After lookups on three separate readings, it drops off the known list.
- **拼** toggles pinyin. **译** switches to selection mode: tap a sentence to select it (tap again for the whole paragraph), then choose Translate from the system menu.
- **Bookmark:** tap the left margin beside a paragraph to bookmark it. The text reopens there. Tap the margin again to remove it. Without a bookmark, a text reopens where you left off.
- **Folders:** the folder button on the main screen makes a folder. The ⋯ button on a text lets you edit its title and body, or move it to a folder. Deleting a folder keeps its texts.
- **Lookups** (list button, next to settings): every word you look up, with how many times. A word is counted once each time you open its entry, and each smaller word you step down to is counted too.
- **Flashcards:** every lookup is a card, with Traditional and Simplified on the front and pinyin and English on the back. Answer Again, Hard, Good or Easy (keys 1 to 4; Space shows the answer). Again brings the word back later in the same quiz; the other three finish it.
  - After 10 different lookups in a text, a bar offers to quiz you on them. Change the number, or turn it off, in Settings.
  - The cards button in a text quizzes every word you've looked up that appears in it.
  - **Review** on the Lookups page covers words that are due, plus up to 20 that have never been quizzed.
  - Scheduling uses FSRS. Only your first answer for a word in each quiz changes its schedule.
- **Export to Anki** (Lookups page): a text file with the fields Character (Traditional), Character (Simplified), Pinyin and English. When importing, choose your note type and check that Existing notes is set to Preserve, so notes you already have aren't changed.
- Settings (gear): light/dark, text size, line spacing, 简/繁, underlining of multi-character words, the quiz prompt, and Export/Import. Export saves one backup file with known words, lookups, card progress, texts, folders and bookmarks. Import merges a backup into what's already on the device.

Texts, folders, known words and card progress are stored on the device only.

## Updating

Bump `VERSION` in `sw.js` whenever any file changes, or installed copies will keep serving the old cache.

## Credits

- Dictionary: [CC-CEDICT](https://cc-cedict.org/wiki/), licensed CC BY-SA 4.0, via the [cedict-json](https://github.com/matt-tingen/cedict-json) package (Dec. 2025 data). See `data/CEDICT-LICENSE.txt`.
- Scheduling: [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.1, MIT License, unmodified. See `vendor/TS-FSRS-LICENSE.txt`.
- Fonts: Source Serif 4 and Source Sans 3 by Adobe, SIL Open Font License 1.1.
