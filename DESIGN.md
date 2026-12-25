---
name: Cognera
description: A light learning workspace with ASCII landscape videos in framed windows.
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
    fontSize: "60px"
    fontWeight: 680
    lineHeight: 1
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

Cognera is white paper on a sage frame, with deep green ink and one green action color. Large, plain headings say where you are; the learning material sits directly on the page with very few boxes. The personality comes from nine ASCII videos, played at full strength in crisp framed windows on every main screen.

**Key Characteristics:**

- White reading paper, a quiet sage frame, one green for every action.
- An ASCII video on every main screen: large, sharp-edged, never faded or tinted.
- Big headings (34 to 60px), body text at 16px, and nothing smaller than 13px.
- Round controls at least 32px high, and soft shadows instead of outlines for things you can press.
- The same layout on a phone, a tablet and a wide window.

## Colors

The Default theme is light: paper `#ffffff`, surface `#f1f6f1`, line `#dde6de`, ink `#13231a`, muted ink `#52635a`, green `#14744a`. **Evening** is the same design after dark, and **Graphite** is the dark palette Default used before. Every surface derives from the active theme, so the other presets and custom themes keep working. Semantic success, warning and error colors keep their meanings. Default bold text is neutral; configured emphasis colors are preserved.

Landscapes carry their own color. Interface controls never take a color from the scene.

**The Window Rule.** The videos have a black ground, so each one sits in a rounded frame with a clear edge. Never fade one into the page, tint it or lower its opacity. Text sits beside or below a window; controls over one have a solid surface. Never play a video behind a form, a question or a learning record.

## Typography

Figtree is bundled locally as `lh-interface`, with Inter behind it for Greek, Cyrillic and Vietnamese. One family does everything; size and weight carry the order. Reading text defaults to 16px; learners keep their reading family, size, heading weight and serif title preferences. Source Sans 3 and JetBrains Mono remain bundled choices. Use sentence case, balanced headings, and no all-caps labels. Truncate navigation titles, never conversation content.

## Layout

The sage frame holds the sidebar and the paper, whose left corners are rounded. Under 928px the sidebar becomes an overlay with a dimmed page behind it, and the paper fills the window.

- **Home:** a wide window on top, then the heading and a full-width composer. Recent sessions and the knowledge atlas follow in two columns, and stack below 980px of content width.
- **Lesson:** a 47rem reading column under a large title. A tall window opens above the title and closes to a band behind the top bar at the speed of the scroll. In wide windows the plan stays beside the text.
- **New session, empty notebook:** the window takes the free height; the heading and action sit under it.
- **Chains:** a band above the count and the table.
- **Sign-in and setup:** the form on paper to the left and a full-height window to the right; below 860px the window moves above the form. The sign-in step has one large headline over the form and nothing else around it; the setup steps add the progress row, and their story line sits under the window.
- **Scene picker:** a solid bar along the foot of the sign-in window holds the scene name, a round still of each of the nine scenes, pause and the art credit. Narrow windows trade the stills for shuffle.
- **Settings:** section list beside the settings; under 640px the list becomes one scrolling row.

## Elevation & Depth

Three soft shadows (`--lift-1` controls, `--lift-2` composer and toolbars, `--lift-3` menus and dialogs) mark what floats. Cards that only group content use the surface color with no border or shadow. In dark themes, depth comes from lighter surfaces.

## Shapes

Controls are pills or circles. Fields and options use 16 to 18px corners, cards 20 to 22px, dialogs 28px. Plan steps are rounded boxes, and the current one has a green glow.

## Components

Home, draft and chat share the same Composer. Question and practice docks keep their folding and editor ownership. Learner messages sit in a tinted bubble; assistant replies read as a continuous document. Settings use labeled groups and rows. Preserve plugin-supplied button colors and native disabled and focus behavior.

**ASCII landscape** (`components/ascii-landscape.tsx`, `app/ascii-landscape.css`). A muted, looping native video over its own still. The frame (`.lh-window`) sets size, corners and edge; each scene's `focus` keeps its subject in view when a window crops it.

- `AsciiLandscape` fills its frame; `scene` pins one landscape instead of the shared one, and `small` uses the light copy for frames under about 300px.
- `AsciiThumb` is a still that plays while its row is hovered or focused.
- `LandscapeCorner` is the window in a dialog header; `LandscapeMiniature` is the one in the sidebar, hidden on Home where the large one shows.
- `landscapeIndexFor(id)` gives a session the same landscape every time.
- While the learner's own AI builds a demo or picture, its card plays a landscape.

A full page load picks a scene different from the last one when browser storage is available. Shuffle and pause never reset a form or draft.

## Motion

Things enter with `--ease-out` and panels move with `--ease-sheet`, in under 300ms. Buttons press to 97% scale. Hover effects apply only to a mouse or trackpad. Reduced motion shows one still landscape frame and removes movement; data saving does the same. Offscreen windows, hidden tabs and the pause button stop every video, and a video loads only once its window is seen. Nothing animates through React state per frame.

Pages change with a short fade and lift (`components/motion/page-transition.tsx`) while the sidebar stays still; one highlight glides to the current item in the sidebar, segmented controls and settings; panels and menus fade out as well as in; new messages rise into a lesson. On practice screens the problem, the answer tools and the verdict arrive piece by piece, and the Type or Draw, pen tool and Teach or Practice highlights glide too. The shared rules are in `app/motion.css` and `lib/motion.ts`, and all of them stop under reduced motion.

**The welcome page is the one exception to the 300ms rule** (asked for by the user). Once a tab session, the landscape fills the screen and settles into its window (about 1.7s, a click or key press skips it), then the headline and form rise in turn. A new scene wipes in over the last, the picker's stills lift under the pointer, and the picture drifts a few pixels against it. Only transforms, opacity and clip paths animate, and reduced motion removes all of it.

Lesson demos are made by whichever AI account the learner connected. They run in a sandboxed frame inside a plain card, so the card must suit any content.

## Do's and Don'ts

- Do use actual learning records and truthful empty states.
- Do preserve user themes, configured emphasis, reading preferences, keyboard shortcuts and plugin contracts.
- Do draw landscapes from the nine supplied exports and their local derivatives; keep `public/landscapes/SOURCES.md` current.
- Do verify menus, expanded questions, long text, and narrow or short layouts in the rendered application.
- Don't fade, tint, blur or redraw the ASCII videos. Play the supplied files.
- Don't replace accessible focus with visual subtlety.
- Don't replace supplied artwork with generated substitutes, stock scenes or remote embeds.
- Don't put landscape motion behind reading text or learning records.
