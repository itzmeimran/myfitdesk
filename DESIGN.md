# MyFitDesk Design System

> Source of truth for the MyFitDesk product UI. Use this document to generate or review interfaces that feel native to the existing application. The implementation in `src/app/globals.css` and the shared components in `src/components` remain authoritative when this document and shipped code differ.

## 1. Brand and product

MyFitDesk is an operational workspace for gym owners and staff. It brings members, memberships, payments, leads, attendance, inventory, WhatsApp communication, reports, billing, and biometric access into one focused product.

The interface should feel:

- Confident, practical, and fast rather than decorative.
- Warm and human rather than clinical SaaS blue.
- Dense enough for daily operations, but never cramped.
- Direct and plain-spoken, with important numbers easy to scan.
- Distinctive through typography, color, rules, and square geometry—not visual effects.

The visual direction is called **Clay & Rust**: warm paper surfaces, dark ink, terracotta action color, and a restrained yellow highlight.

## 2. Core principles

1. **Operations first.** Put the task, status, number, or decision ahead of decoration.
2. **One clear primary action.** A screen or sheet normally has one terracotta primary action; supporting actions are bordered or text-only.
3. **Strong hierarchy, quiet chrome.** Display type and dark surfaces carry emphasis. Most containers remain paper-colored with thin rules.
4. **Meaning is written.** Never rely on color alone for status, charts, validation, or urgency. Pair color with a label, icon, value, or explanation.
5. **Truth over filler.** Omit an empty supporting line instead of inventing placeholder copy. State metric periods and scopes explicitly.
6. **Responsive by reflow.** Wrap actions and bands, collapse navigation, and stack content. Do not simply shrink desktop UI.
7. **Accessible by default.** Maintain visible focus, keyboard behavior, adequate targets, semantic labels, and reduced-motion support.

## 3. Brand assets

Use the supplied logo assets; do not redraw or approximate the mark.

- Primary mark: `Myfitdesk brand logo/assets/myfitdesk-mark.svg`
- Inverse mark: `Myfitdesk brand logo/assets/myfitdesk-mark-inverse.svg`
- Ink monochrome: `Myfitdesk brand logo/assets/myfitdesk-mark-mono-ink.svg`
- Cream monochrome: `Myfitdesk brand logo/assets/myfitdesk-mark-mono-cream.svg`
- Lockups: `Myfitdesk brand logo/assets/myfitdesk-lockup.png` and `myfitdesk-lockup-dark.png`
- Favicons: use the supplied files in the same asset directory.

Preserve the artwork colors and proportions. Give the mark clear space of at least one bar thickness on every side. Do not place the standard dark mark on the ink surface; use the inverse asset there.

## 4. Color tokens

The product is light-theme only. Do not auto-generate a dark application theme by inverting these tokens.

### Foundation

| Token | Hex | Role |
|---|---:|---|
| `ink` | `#1B1512` | Primary text, strong borders, dark surfaces, navigation |
| `ink-2` | `#302620` | Secondary dark surface |
| `paper` | `#F7F2EA` | Main canvas, cards, fields, menus |
| `sand` | `#EDE4D6` | App surround, quiet fill, inactive surfaces |
| `wash` | `#EFE8DD` | Soft marketing or informational wash |
| `line` | `#E4DACB` | Standard rules and component borders |
| `ink-line` | `#3C332C` | Rules on dark surfaces |

### Text

| Token | Hex | Role |
|---|---:|---|
| `mute` | `#6F6259` | Secondary copy and field placeholders |
| `mute-2` | `#8A7E73` | Eyebrows, metadata, quiet labels |
| `mute-3` | `#B3A99D` | Text and icons on dark surfaces |
| `faint` | `#A9A69B` | Very low-emphasis content |
| `on-ink-mute` | `#C9BFB3` | Muted long-form copy on ink |

### Brand and semantic colors

| Token | Hex | Role |
|---|---:|---|
| `accent` | `#BF3B15` | Primary actions, urgent attention, active emphasis |
| `on-accent` | `#F7D6C6` | Secondary text on accent surfaces |
| `highlight` / `hi` | `#F2C14E` | Selective highlight, active rule, positive emphasis on ink |
| `on-highlight` | `#6B3B10` | Text on yellow highlight |
| `positive` | `#0A8A6F` | Success, confirmed, delivered, positive values |
| `on-positive` | `#EAF6F2` | Text/surface pairing for positive states |
| `warning` | `#C98A12` | Needs attention, pending, caution |
| `on-warning` | `#FBF1DE` | Warning wash |
| `ok` | `#2F6B3A` | Calm operational success |
| `tint` | `#FBEEE8` | Soft accent wash |

Status washes and borders:

- OK: text `#2F6B3A`, border `#B9D3BD`, background `#EEF4EC`
- Caution: text `#8A5A0F`, border `#EAD59F`, background `#FBF4E2`
- Alert: text `#BF3B15`, border `#E9B9A6`, background `#F9EBE3`

Use saturated color sparingly. The normal screen is mostly `paper`, `ink`, `line`, and muted text. A full accent or ink fill should communicate hierarchy, not decorate an arbitrary card.

## 5. Typography

### Families

- **Display:** Archivo Black, weight 400. Use for page titles, major values, hero statements, and strong empty-state titles.
- **Body/UI:** Space Grotesk, variable weight. Use everywhere else: paragraphs, labels, controls, tables, navigation, and metadata.

Do not substitute a serif face, geometric display novelty font, or generic system font in generated designs.

### Type scale

| Style | Specification | Use |
|---|---|---|
| Display XL | Archivo Black, 44px, line-height 1, tracking -0.02em | Rare financial or hero value |
| Page title | Archivo Black, 26px mobile / 34px desktop, line-height 1.05, tracking -0.025em | Screen heading |
| KPI hero | Archivo Black, 25–30px, line-height 1 | Primary band value |
| KPI value | Archivo Black, 21–23px, line-height 1 | Secondary metrics |
| Card title | Space Grotesk, 13–16px, bold | Section/card title |
| Body | Space Grotesk, 12.5–14px, regular, relaxed line-height | Explanations and content |
| UI label | Space Grotesk, 11–12.5px, bold | Buttons and controls |
| Eyebrow | Space Grotesk, 9.5–10px, bold, uppercase, tracking 0.14–0.16em | Page/section/KPI labels |
| Metadata | Space Grotesk, 10–11px | Dates, counts, hints |

Use sentence case for headings and actions. Reserve all caps and wide tracking for short structural labels, eyebrows, and compact status badges. Avoid all-caps paragraphs.

## 6. Geometry, spacing, borders, and depth

### Geometry

Square and rectilinear geometry is a signature of MyFitDesk.

- Cards, inputs, buttons, dropdowns, sheets, tabs, KPI bands, and navigation items normally have **0px corner radius**.
- Use circles only when the object is inherently circular: profile photos, live-status dots, notification dots, camera controls, or spinner rings.
- A previewed photo may use a small radius, but this is not a general card treatment.

### Spacing

Base the composition on a 4px rhythm, with these common values:

- 4px: tight label/icon separation
- 8px: compact internal gap
- 10–12px: control groups and dense cards
- 16px: standard mobile card padding
- 20–24px: standard desktop card or section padding
- 24px: common vertical section gap
- 32px: desktop page padding and major separation

Default dashboard page wrapper: `16px 16px 20px` on mobile, growing to approximately `32px` horizontal and vertical padding on desktop. Main content is usually centered at a maximum width near 896px; data-heavy screens may use the full available canvas.

### Borders

- Standard structural border: `1.5px solid line`.
- Strong border: `1.5px solid ink`.
- Dark-surface divider: `1px–1.5px solid ink-line`.
- Quiet internal rule: `1px solid line`.
- Prefer borders and rules over floating card shadows.

### Shadows

Keep ordinary cards flat. Shadows are reserved for layers that physically float:

- Dropdown/menu: `0 10px 28px -12px rgba(27,21,18,.45)`
- Calendar/popover: `0 12px 34px rgba(20,14,10,.20)`
- Hoverable dashboard tile: subtle `0 6px 18px rgba(27,21,18,.08)`

Do not add glassmorphism, large blurred shadows, gradients, or glossy effects.

## 7. Iconography

Use the existing semantic icon aliases from `src/core/ui/icons.ts`. Icons are simple, outlined, and functional.

- A styled text button includes an icon that repeats the action's meaning: save + disk, delete + bin, export + download.
- Place the icon before the label. The only common exception is a pager's “Next” arrow.
- Use icon-only controls only where space is constrained; always provide a visible tooltip and an accessible name.
- Typical icon sizes: 13–16px in compact controls, 16–18px in standard controls, and about 20px in navigation.
- Do not mix emoji, filled illustration icons, or unrelated icon families into product chrome.

## 8. Core components

### Buttons

All buttons are square-cornered, bold, icon-led, and show a visible ink focus outline with a 2px offset.

| Variant | Treatment | Use |
|---|---|---|
| Primary | Accent fill, paper text; hover becomes ink | One main action on a screen or sheet |
| Secondary | Paper fill, 1.5px line border, ink text | Supporting actions |
| Outline | Transparent, ink border; hover fills ink | Marketing or high-contrast paired action |
| Ink | Ink fill, yellow label; hover becomes accent/paper | A single strong decision on a special card |
| Danger | Transparent, soft accent border and accent text | Destructive actions |
| Text | No box, accent text, underline on hover | Quiet inline action |

Sizes:

- Standard: minimum height 44px, 12.5px label, 16–20px horizontal padding.
- Compact: minimum height 34px, 11px label, 12–14px horizontal padding.
- Large marketing: minimum height 52px, tracked uppercase label.
- Icon-only: 38px square.

Disabled controls use reduced opacity and no pointer interaction. Press interaction scales to 97% when motion is allowed.

### Form fields

- Paper background, 1.5px line border, ink text.
- Standard field/Select height is at least 42px; primary tap targets should reach 44px where possible.
- Standard field text is 13px. Labels are compact, bold, and explicit.
- Placeholder and helper copy use `mute`; validation text and border use `accent`.
- On focus/open, change the border to `ink` and retain a visible focus indicator.
- Keep labels outside fields; do not rely on placeholder-only labeling.
- Use the existing reusable `Select` component for dropdowns. Do not introduce native `<select>` styling or a one-off dropdown design.
- Dropdown menus are paper panels with a strong ink border, square corners, a restrained floating shadow, sand hover/active rows, and an accent checkmark for the selected option.

### Cards and panels

Default card:

- Paper or transparent-on-paper surface
- 1.5px `line` border
- 16px mobile / 20–24px desktop padding
- No corner radius
- No shadow

Dark feature card:

- Ink background, paper text, ink-line border
- Yellow top rule or eyebrow may signal the featured metric
- Muted dark-surface copy uses `mute-3`
- Use sparingly—normally once in a composition

Interactive tiles may lift by 2px and gain a faint shadow on hover. Static cards remain still.

### Page header

Structure:

1. Small uppercase muted eyebrow
2. Archivo Black page title
3. Optional one-line muted subtitle
4. Right-aligned screen actions

Actions wrap below the title and remain right-aligned on narrow screens. Do not squeeze the heading to preserve one row.

### Section heading

Use a 10px uppercase tracked label followed by a flexible 1px line. The trailing slot may contain one quiet note, highlight chip, or compact action. This device creates rhythm without adding boxed headers.

### KPI bands

Use one bordered band divided by 1.5px rules. The first cell may be the hero, filled with accent or ink; remaining cells stay paper. Values use Archivo Black, while labels are 9.5px uppercase tracked text.

KPI cells wrap into complete rows and expand to fill leftover width. Long currency values should reduce responsively rather than clip. Always state the timeframe or scope in the note when ambiguity is possible.

### Status badges and pills

- Badge: 1.5px border, square corners, 9.5px uppercase bold text, compact padding.
- Positive: green; warning/pending: amber; danger/attention: accent; neutral: muted.
- Status pills may use a very light wash, but should remain restrained.
- Always include a readable status word. Color reinforces; it never substitutes.

### Tabs

Primary screen tabs use a full-width ink bar. Cells divide the width evenly; labels are centered and may wrap. The active tab uses a 3px accent/yellow rule and stronger text. On narrow screens, a deliberately single-line tab set may scroll horizontally.

### Sheets and dialogs

- Mobile: bottom sheet with a square top edge and full-width action area.
- Desktop: constrained panel/dialog, still square-cornered.
- Use strong borders, paper surface, clear title, short explanation, and explicit actions.
- Keep the destructive action visually distinct and require confirmation for irreversible work.

### Empty and error states

Center a concise display title, one useful explanation, and at most one clear recovery/creation action. Do not use whimsical filler illustration in operational views. An empty state should explain the next useful step.

### Tables and lists

- Prefer clear row separators over card-per-row decoration on dense screens.
- Keep primary identity and action visible; secondary metadata can wrap or stack on mobile.
- Use tabular alignment for numbers where possible.
- Row tinting is extremely light and secondary to a written badge.
- Provide a mobile representation instead of forcing a wide desktop table into a tiny viewport.

## 9. Navigation and shell

### Desktop

- At 1024px and wider, use a fixed 240px ink sidebar with paper text.
- Between 768px and 1023px, reduce it to a 64px icon rail.
- Separate the profile/sign-out area with an ink-line rule.
- Active navigation must be obvious from more than color alone.

### Mobile

- Replace the sidebar with a compact header and fixed five-item bottom navigation.
- Bottom tabs are at least 62px high and combine icon + bold 11px label.
- Reserve bottom padding in content so fixed navigation never covers actions or rows.

### Main canvas

Use a paper content canvas inside the warmer sand application surround. The top header is paper with a strong 1.5px ink bottom border. Keep the shell stable while page content scrolls.

## 10. Data visualization

Chart surface is `#F7F2EA`. Use this fixed categorical palette in order:

1. Rust `#BF3B15`
2. Green `#0A8A6F`
3. Amber `#C98A12`
4. Violet `#6D4BB5`

Supporting chart colors:

- Grid: `#E4DACB`
- Axis text: `#8A7E73`
- Reference/Other: `#B3A99D`

Rules:

- Assign color consistently to the same entity; never recolor based on rank.
- Do not cycle beyond four categorical colors. Fold the rest into “Other.”
- Never color data-label text with the series color; show a swatch beside normal ink text.
- Every chart needs visible labels and/or a table view. Color alone must not carry the data.
- Status colors and categorical colors are separate systems.

## 11. Content and voice

MyFitDesk copy is concise, specific, and operational.

- Prefer verbs: “Add member,” “Record payment,” “Chase dues,” “Send reminder.”
- Explain what happened and what to do next.
- State timeframes: “Next 7 days,” “This month,” “Last 30 days.”
- State scope when relevant: current branch, all branches, selected period.
- Avoid vague labels such as “Submit,” “Proceed,” or “Manage” when a specific action fits.
- Use calm language for warnings. Reserve urgent language for genuinely blocking or destructive conditions.
- Format dates and wall-clock schedules for IST (`Asia/Kolkata`) in the application experience.

## 12. Motion

Motion should clarify state changes, not create spectacle.

- Hover/press color transitions: about 100–150ms.
- Fade/scale layer entrance: about 160–220ms.
- Dashboard rise-in: about 450ms with a subtle 8px offset and small stagger.
- Data reveal: up to about 800–1200ms for charts or number changes.
- Keep movement small. No bouncing cards, parallax, or continuous decorative animation.
- Respect `prefers-reduced-motion`; render the final state immediately and retain static loading indicators.

## 13. Accessibility requirements

- Minimum target size is normally 44px; compact 34–38px controls are for dense secondary toolbars only.
- Every interactive element has a visible keyboard focus outline.
- Icon-only controls require an accessible name and tooltip.
- Dropdowns, tabs, sheets, and menus support keyboard navigation and correct ARIA semantics.
- Maintain text contrast on paper, accent, ink, highlight, and semantic washes.
- Do not communicate status, chart identity, selection, or validation by color alone.
- Preserve zoom and text wrapping; do not clamp essential labels or values.
- Loading state must not remove the user's current context.

## 14. Responsive rules

- Mobile first; common breakpoints are 768px (`md`) and 1024px (`lg`).
- Two-column metric grids become four columns when space allows.
- Header actions wrap beneath the title on small screens.
- KPI bands wrap cells and distribute the last row across available width.
- Horizontal scrolling is acceptable for intentional comparison strips and single-line tab bars, not as a default page behavior.
- Sheets move from bottom-docked mobile panels to constrained desktop panels.
- Keep financial and identifier values readable; responsively reduce display size before allowing clipping.

## 15. Do and do not

### Do

- Use warm paper, strong ink, thin rules, and selective rust/yellow emphasis.
- Use Archivo Black to make a few important headings and figures unmistakable.
- Keep containers flat and square.
- Reuse established shared components and tokens.
- Make actions, statuses, metric scope, and next steps explicit.
- Use negative space and section rules to organize dense operational content.

### Do not

- Do not turn MyFitDesk into a blue/purple gradient SaaS dashboard.
- Do not round every card, field, and button.
- Do not use floating white cards with heavy shadows on a gray background.
- Do not add color merely to make a screen feel lively.
- Do not place multiple competing primary actions in one section.
- Do not create new dropdown, button, badge, or status treatments when a shared pattern exists.
- Do not use decorative illustrations where real operational data or guidance belongs.
- Do not infer a dark theme from the ink sidebar or dark feature cards.

## 16. Reference composition

A representative dashboard screen should read in this order:

1. Stable application shell: ink sidebar or mobile bottom navigation.
2. Paper top bar with organization/branch context and compact account actions.
3. Page header with eyebrow, display title, summary, and one primary action.
4. KPI band or compact operational tiles.
5. Sections separated by labeled rules rather than oversized card headers.
6. Flat bordered lists/cards for work in progress.
7. At most one ink or accent feature panel for the most important metric or decision.

The finished interface should feel like a well-made physical operations ledger translated into a responsive application: warm, sturdy, legible, and decisive.
