---
name: Cognera
description: A light learning workspace with live ASCII landscapes at its edges.
colors:
  canvas: "#ffffff"
  surface: "#f1f6f1"
  edge: "#dde6de"
  text: "#13231a"
  text-muted: "#52635a"
  accent: "#14744a"
  accent-ink: "#ffffff"
  hover: "#e3e8e3"
  error: "#b23a26"
  warning: "#8a5a08"
  evening-canvas: "#131a16"
  evening-surface: "#1c2520"
  evening-edge: "#2c3831"
  evening-text: "#edf3ee"
  evening-text-muted: "#a3b2a8"
  evening-accent: "#7fd3a3"
typography:
  caption:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  control:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "15px"
    fontWeight: 550
    lineHeight: 1.4
  body:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  question:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "21px"
    fontWeight: 620
    lineHeight: 1.32
    letterSpacing: "-0.018em"
  lesson-display:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "56px"
    fontWeight: 680
    lineHeight: 1.03
    letterSpacing: "-0.04em"
  studio-display:
    fontFamily: "lh-interface, sans-serif"
    fontSize: "76px"
    fontWeight: 680
    lineHeight: 0.98
    letterSpacing: "-0.045em"
rounded:
  control: "99px"
  field: "16px"
  card: "20px"
  composer: "28px"
  dialog: "28px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
  composer:
    backgroundColor: "{colors.canvas}"
    rounded: "{rounded.composer}"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
---

## Overview

**Creative North Star: "A morning desk with a window onto the landscape."**

Cognera is white paper on a sage frame, with deep green ink and one green action color. Large, plain headings say where you are; the learning material sits directly on the page with very few boxes. The personality comes from nine ASCII landscapes, drawn live in real characters, that open at the edge of every main screen and thin out into the page.

**Key Characteristics:**

- White reading paper, a quiet sage frame, one green for every action.
- ASCII landscapes on every screen, printed dark enough to read as characters.
- Big headings (40 to 76px), body text at 16px, and nothing smaller than 13px.
- Round controls at least 32px high, and soft shadows instead of outlines for things you can press.
- The same layout on a phone, a tablet and a wide window.

## Colors

The Default theme is light: paper `#ffffff`, surface `#f1f6f1`, line `#dde6de`, ink `#13231a`, muted ink `#52635a`, green `#14744a`. **Evening** is the same design after dark, and **Graphite** is the dark palette Default used before. Every surface derives from the active theme, so the other presets and custom themes keep working. Semantic success, warning and error colors keep their meanings. Default bold text is neutral; configured emphasis colors are preserved.

Landscapes carry their own color. Interface controls never take a color from the scene.

**The Readable Foreground Rule.** The landscape thins out to paper before it reaches text. Controls that float over it sit on a solid surface. Never print characters behind a form, a question or a learning record.

## Typography

Figtree is bundled locally as `lh-interface`, with Inter behind it for Greek, Cyrillic and Vietnamese. One family does everything; size and weight carry the order. Reading text defaults to 16px; learners keep their reading family, size, heading weight and serif title preferences. Source Sans 3 and JetBrains Mono remain bundled choices. Use sentence case, balanced headings, and no all-caps labels. Truncate navigation titles, never conversation content.

## Layout

The sage frame holds the sidebar and the paper, whose left corners are rounded. Under 928px the sidebar becomes an overlay with a dimmed page behind it, and the paper fills the window.

- **Home:** the landscape opens on the right, with the heading and composer over the clear side. Recent sessions and the knowledge atlas follow in two columns, and stack below 980px of content width.
- **Lesson:** a 47rem reading column under a large title. The landscape shows in full at the top of a lesson and folds to a strip as you read. In wide windows the plan stays beside the text.
- **New session:** a heading and composer beside the landscape.
- **Sign-in and setup:** the form on paper to the left and the landscape to the right; below 860px the landscape moves above the form.
- **Settings:** section list beside the settings; under 640px the list becomes one scrolling row.

## Elevation & Depth

Three soft shadows (`--lift-1` controls, `--lift-2` composer and toolbars, `--lift-3` menus and dialogs) mark what floats. Cards that only group content use the surface color with no border or shadow. In dark themes, depth comes from lighter surfaces.

## Shapes

Controls are pills or circles. Fields and options use 16 to 18px corners, cards 20 to 22px, dialogs 28px. Plan steps are rounded boxes, and the current one has a green glow.

## Components

Home, draft and chat share the same Composer. Question and practice docks keep their folding and editor ownership. Learner messages sit in a tinted bubble; assistant replies read as a continuous document. Settings use labeled groups and rows. Preserve plugin-supplied button colors and native disabled and focus behavior.

**ASCII landscape** (`components/ascii-landscape.tsx`, `lib/ascii-landscape-renderer.ts`). One WebGL canvas per open landscape draws a small, dot-free copy of the clip as characters. The character comes from local brightness, and its ink stays dark on light paper (light on dark paper) so the art is easy to see. `edge` sets how far the art thins out into the page on each side.

- `AsciiLandscape` is the live surface; `scene` pins one landscape instead of the shared one.
- `AsciiThumb`, `LandscapeCorner` and the sidebar miniature use printed stills.
- `landscapeIndexFor(id)` gives a session the same landscape every time.
- While the learner's own AI builds a demo or picture, its card shows a moving strip of the lesson's landscape.

A full page load picks a scene different from the last one when browser storage is available. Shuffle and pause never reset a form or draft.

## Motion

Things enter with `--ease-out` and panels move with `--ease-sheet`, in under 300ms. Buttons press to 97% scale. Hover effects apply only to a mouse or trackpad. Reduced motion shows one still landscape frame and removes movement; data saving does the same. Offscreen, covered and hidden landscapes stop drawing. Nothing animates through React state per frame.

Lesson demos are made by whichever AI account the learner connected. They run in a sandboxed frame inside a plain card, so the card must suit any content.

## Do's and Don'ts

- Do use actual learning records and truthful empty states.
- Do preserve user themes, configured emphasis, reading preferences, keyboard shortcuts and plugin contracts.
- Do draw landscapes from the nine supplied exports and their local derivatives; keep `public/landscapes/SOURCES.md` current.
- Do verify menus, expanded questions, long text, and narrow or short layouts in the rendered application.
- Don't fade the ASCII art to a faint texture. Where it shows, it should read as characters.
- Don't replace accessible focus with visual subtlety.
- Don't replace supplied artwork with generated substitutes, stock scenes or remote embeds.
- Don't put landscape motion behind reading text or learning records.
