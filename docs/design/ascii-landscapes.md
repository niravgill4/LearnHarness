# ASCII landscape surfaces

## Direction

The user chose "Morning" from four versions of a light redesign and asked for more ASCII art, because it was too faint before. So each landscape is now drawn in real characters, dark enough to read as characters, on every main screen. DESIGN.md records the system as built.

## Where it appears

| Screen | Landscape |
|---|---|
| Home | Live, opening to the right of the heading |
| Lesson and practice | Live header that folds to a strip as you read; the session keeps the same scene every time |
| New session, Notebook without pages, Chains, sign-in and setup | Live |
| Sessions list, sidebar, Settings, lesson setup | Printed stills |
| A demo or picture being built | A moving strip of the lesson's scene |

## How it is drawn

`lib/ascii-landscape-renderer.ts` runs one WebGL canvas per surface. For each character cell it samples the clear clip (`public/landscapes/clear`), picks a character by brightness, and prints it in a dark ink of that scene's color, or a light ink on dark paper. `edge` thins the art into the page before it reaches text.

## Runtime rules

- Decorative: hidden from screen readers, never captures pointer events.
- A printed still shows until the first frame, and stays without WebGL.
- Reduced motion and data saving draw one frame. Offscreen surfaces, hidden windows and the pause button stop drawing.
- No React updates per frame.
- Scene and pause use versioned browser storage and work without it.

## Sources

Nine user-supplied exports from https://www.ascii-magic.com/ascii (MIT licensed per the gallery FAQ). `public/landscapes/SOURCES.md` records files and processing. A credit link sits with the scene controls on sign-in and setup.
