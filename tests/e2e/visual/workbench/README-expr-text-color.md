# V-EXPR-TEXT-COLOR: Expression Text Color

In an expression field, plain text (punctuation, operators, numbers) uses the app's foreground color in the dark and the light theme; names keep their syntax color.

## Prerequisites

No seed script. `v-expr-text-color.spec.ts` seeds one Test per theme through `POST /tests` and deletes it afterwards: the Integer variable `count` (41), the Integer expression variable `e_next` (`count + 1`) and a Log Block whose message expression is `str(count + 1)`.

## Steps

1. Open the seeded Test in the Workbench; for the light theme, switch with the theme toggle.
2. Open the Log Block's window and read the message field.
3. Press Ctrl+E, read the full editor, type ` * 2` at the end and press Apply.
4. Save the Block window and open it again.
5. Open the Edit variable window of `e_next`.

## Validation

- In the Block window field, the full editor (before and after typing), the field after Apply, the reopened window and the Edit variable window: `(`, `)`, `+`, `*` and the numbers have the computed color of `var(--foreground)`.
- The variable name `count` keeps its syntax color: `#22d3ee` in the dark theme, a darker shade of cyan in the light theme; no name has the foreground color.
- A screenshot of the field, the full editor and the Edit variable window is attached per theme.
