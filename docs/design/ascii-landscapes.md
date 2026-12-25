# ASCII landscape videos

## Direction

The user chose "Morning" from four versions of a light redesign and asked for more ASCII. That was first built as characters drawn live, which the user corrected: they meant more of the nine ASCII videos they supplied. So the app plays those files, at full strength, in framed windows on every main screen. DESIGN.md records the system as built.

## Where they play

| Screen | Window |
|---|---|
| Home | Wide, on top, with the scene name, shuffle and pause |
| Lesson and practice | Tall above the title, closing to a band as you scroll; the session keeps the same scene every time |
| New session, new practice, Notebook without pages | Fills the free height above the heading |
| Chains | A band above the table |
| Sign-in and setup | Full height beside the form, or above it on a phone, with a picker for all nine scenes along its foot. On the first visit of a tab session it opens full screen |
| Sidebar, Settings, model setup, lesson setup | A small window |
| Sessions on Home | A still that plays on hover or focus |
| A demo or picture being built | A window in its card |

## Runtime rules

- Decorative: hidden from screen readers, never captures pointer events.
- The still shows first and stays if the video can't play. The video fades in on its first frame.
- A video loads only when its window is seen. Offscreen windows, hidden tabs and the pause button pause it; a replaced scene drops its download.
- Reduced motion and data saving show the still and load no video.
- Small windows use `public/landscapes/small`.
- Scene and pause use versioned browser storage and work without it.

## Sources

Nine user-supplied exports from https://www.ascii-magic.com/ascii (MIT licensed per the gallery FAQ). `public/landscapes/SOURCES.md` records files and processing. A credit link sits with the scene controls on sign-in and setup.
