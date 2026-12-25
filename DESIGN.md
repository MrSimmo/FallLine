# Design spec — Fall Line

Updated: 2026-12-25
Sources: no brand guide exists. Drawn from alpine race furniture: giant-slalom flags, numbered piste markers, piste maps, safety netting.

## Idea
The interface is made of things found on a ski run. Buttons are giant-slalom flags on two poles, alternating red and blue as gates do. Runs are chosen on a piste map drawn from the real course data, with round numbered markers. Main lists step down and to the right, following the fall line. The live 3D mountain is always the background, never a flat colour.

## 1. Tokens

### Colour
| Token | Value | Use |
|---|---|---|
| `--ink` | `#0b1f3a` | Text on snow, HUD plates, panels |
| `--ink-soft` | `#1c3a63` | Secondary plates, pressed panels |
| `--snow` | `#f6fafd` | Text on ink, light panels |
| `--ice` | `#c9dcec` | Secondary text on ink, rules |
| `--red` | `#d4152f` | Red gate: primary action, bad news |
| `--blue` | `#0b4fd1` | Blue gate: second action |
| `--sun` | `#ffc21a` | Flow, focus ring, rewards |
| `--green` | `#1f9d55` | Green piste, gate passed, time gained |
| `--piste-black` | `#12161f` | Black piste |
| `--gold` / `--silver` / `--bronze` | `#e8b321` / `#b9c4cf` / `#c07a45` | Medals only |

### Typography
One family, Archivo variable (width 62–125, weight 100–900). Width does the work a second typeface would.
| Token | Setting | Size | Use |
|---|---|---|---|
| `--type-mark` | width 125, weight 900 | clamp(44px, 9vw, 132px) / 0.86 | Wordmark, title screen only |
| `--type-display` | width 118, weight 850 | clamp(26px, 4vw, 52px) / 1 | Screen titles, results time |
| `--type-number` | width 112, weight 800, tabular figures | 20–64px / 1 | Speed, time, distance |
| `--type-action` | width 108, weight 750 | 18–22px / 1.1 | Buttons |
| `--type-body` | width 100, weight 500 | 15–17px / 1.45 | Everything else |

Sentence case everywhere, including the wordmark and labels.

### Spacing and layout
Scale: 4, 8, 12, 16, 24, 32, 48, 72. Breakpoints: compact ≤ 560px wide; short ≤ 480px high; wide ≥ 960px. All edges respect safe-area insets.

### Shape and depth
Flags and panels are square-cornered with a skew of `--slope` (−8°) where they carry an action. Markers are full circles. No shadows; panels are solid `--ink` at 92% so text never depends on what is behind.

### Motion
Hover or focus flexes a flag as if brushed (180 ms). Screens change with a 260 ms slide along the slope. Counters tick only on results. Reduced motion: no flex, no slide, no camera shake or speed streaks.

## 2. Components and patterns
- **Flag button:** solid panel between two thin poles that stand above and below it. Red is the main action on a screen; at most one.
- **Wordmark:** snow lettering on an ink race banner that hangs off the left edge, with two ski tracks beneath. Never set directly on the scene.
- **Text button:** label with a 2px rule beneath, for quiet actions.
- **Marker:** white ring, grade-coloured disc, number. Same drawing as the markers beside the piste.
- **HUD plate:** skewed ink plate, snow text, no border.
- **Medal:** disc in the medal colour on two crossed ski lines; empty state is an outline.
- **Empty and error states:** say what to do next ("Ski it once to set a time").

## 3. Avoid
All-caps labels, eyebrow text above headings, rounded cards, drop shadows, glass blur, gradients as decoration, arrows after labels, emoji.

## 4. Accessibility
Text contrast ≥ 4.5:1 against its own plate. Focus: 3px `--sun` outline, 3px offset. Touch targets ≥ 44px. Red and blue gates also differ by lightness, and pass or miss is told in words and sound as well as colour. All menus work by keyboard and gamepad.

## 5. Themes
One theme. At night the HUD keeps the same ink plates.

## 6. Gaps
None open.
