# Query icons

Query's icon set: 180 icons drawn from the construction of the Query mark. This folder is the source; the app imports the generated output from `src/components/icons/`. Other StackBlitz products keep their own icons and do not pull from here.

The design board with every icon lives in Figma. Figma is a mirror of this folder, not the source: change an icon here, then sync Figma.

## Using an icon

```tsx
import { Icon } from '@/components/icons/Icon';

<Icon name="users" />                      // 16px, inherits text color
<Icon name="database" size={20} />
<Icon name="warning" title="Query failed" /> // icon with no visible label next to it
```

- **Sizes:** 16, 20 and 24 for UI; 48 for display. Avoid 32 (no extra detail over 24) and anything under 16 (the cuts fill in).
- **Filled, not stroked.** Color with `color` or `className="text-…"`. `stroke` and `strokeWidth` do nothing.
- **Finding the right icon:** `src/components/icons/icons.json` lists every icon with its usage and search keywords. Agents should read that file rather than the Figma page.
- **Coming from Lucide:** `lucide-map.json` is keyed by Lucide's own export names, exactly as you import them (`Trash2` → `trash`, `CheckIcon` → `check`). It covers every Lucide icon query-new imports today, so a swap is a lookup per import.

## How the icons are drawn

Everything is on a 12-unit grid (1 unit = 2px at 24px), live area 1–11, with strokes 1 unit thick and centered on half units. Strokes are filled shapes, so every corner is cut exactly:

1. **Joined corners.** Where two strokes turn a right angle they stay one solid shape, and the outer corner gets a 1-unit chamfer (2px at 24px). That small cut is the trace of the Q; the Q's split corner itself is the logo's.
2. **Other angles** are mitred, then cut flat through the vertex.
3. **Ends are square**, including standalone bars (plus, close, menu) and inner details like clock hands.
4. **Round things are round.** Circles are true circles; the rings of round icons (clock, search, user heads, check-circle) are too.
5. **Never reuse the Q silhouette** in an icon: the mark is the logo's.

These are the "B" rules adopted in Dec 2026. The first version split every right-angle corner, gave bars 45° tips and drew circles as octagons, and it read as broken at 16px. Each rule is a switch at the top of `engine.py` (`PINCH`, `CORNER_CUT`, `TIPPED_BARS`, `ROUND`). `ROUND` only covers octagons built from paths: the rings of search, clock, check-circle, user, users, user-plus, zoom-in and zoom-out call `circle()` directly, and image's sun is a disc, so restoring the old look also means changing those call sites.

`engine.py` implements these rules; `icons.py` has one function per icon.

## Changing or adding an icon

```bash
pip install -r design/icons/requirements.txt
# edit icons.py (geometry), categories.py (where it shows), keywords.py (usage + search words)
python design/icons/build.py
```

Open a PR with both the source and the regenerated files. CI runs `build.py --check` and fails if the generated files don't match the source, and `icons.test.ts` checks the outputs agree with each other. Design reviews the picture: attach before and after screenshots of the icons you changed.

## Files

| File | What it is |
| --- | --- |
| `engine.py` | Construction rules: pinched paths, rings, bars, clipping |
| `icons.py` | One function per icon |
| `categories.py` | Display order and categories |
| `keywords.py` | Usage line and search keywords per icon |
| `lucide-map.json` | Lucide export name (as imported) → Query name |
| `build.py` | Writes `src/components/icons/{svg/,icons.json,paths.generated.ts,lucide-map.json}` |
