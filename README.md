# Mot à mot

A personal French-learning web app in the spirit of FluentU. A YouTube video plays with its **French transcript synced underneath**. Words and expressions that come with an explanation are highlighted. **Tap** one (or **hover** on a computer) to see its meaning in context. Tap any other word for a dictionary definition. Saved words go to a **spaced-repetition review** and can be **exported** to the *Français de poche* app.

Plain HTML/CSS/JS, with no build step and no server. It's hosted on GitHub Pages.

## Using it

- **Vidéos**: lessons (with ready-made explanations) and quick adds (YouTube link + pasted transcript, dictionary definitions only).
- In a lesson:
  - Tap a timestamp to jump the video there.
  - Tap a word to explain it. While the explanation is open, tap another word in the sentence to extend the selection to an expression.
  - Controls: ⏮ ⏭ move between lines, ↺ replays the current line, **Pause/ligne** stops after each line, **1×** changes the speed, **Suivre** turns transcript auto-scroll on or off.
  - Keyboard: space, ← →, `r`.
- **Mots**: your saved words. Exports:
  - **Exporter pour Français de poche**: JSON with that app's item fields.
  - **CSV**
  - **Sauvegarde**: full backup. Import it on another device to merge.
- **Réviser**: flashcards with the sentence where you met the word. Encore / Difficile / Bien / Facile schedules the next review.

Your words are stored in the browser (`localStorage`) on each device. Use Sauvegarde → Importer to move them between devices.

## Adding a lesson

```
python3 tools/new_lesson.py --id meteo-nice --title "La météo à Nice" \
  --url "https://www.youtube.com/watch?v=XXXXXXXXXXX" --level B1 \
  --transcript transcript.txt --items items.json
```

- `transcript.txt` can be a YouTube transcript (copied with or without timestamps) or an `.srt`/`.vtt` file.
- The script writes `lessons/<id>.json`, updates `lessons/index.json`, and lists any item it can't find in the transcript.

### Lesson format (`lessons/<id>.json`)

```jsonc
{
  "id": "meteo-nice", "title": "La météo à Nice", "youtube": "VIDEO_ID", "level": "B1",
  "lines": [{"s": 3.0, "e": 6.2, "t": "Il fait un temps de chien aujourd'hui."}],
  "items": [{
    "term": "un temps de chien",          // text as it appears in the transcript
    "forms": ["temps de chien"],           // optional: other spellings/inflections that also appear
    "lines": [0],                          // optional: limit to these line indexes
    "lemma": "un temps de chien", "kind": "expression", "pos": "idiom", "reg": "familier",
    "en": "awful weather", "df": "un très mauvais temps", "note": "Literally 'dog weather'.",
    "ex": "Quel temps de chien ce matin !", "exEn": "What awful weather this morning!"
  }]
}
```

- `kind` is `word` or `expression`. `reg` is `courant`, `familier`, `soutenu` or `argot`. Non-`courant` items get a red underline.
- Matching ignores case and apostrophe style and only counts whole words. When several items overlap, the longest wins.
- Guideline for explanations: cover B1+ words and every idiom or colloquial expression. Skip basic vocabulary, which the Wiktionary fallback handles.

## Notes

- The YouTube player uses the official IFrame API. Words you tap that aren't in a lesson are looked up through the Wiktionary REST API.
- Keep this repo **private** if lessons contain transcripts of other people's videos.
