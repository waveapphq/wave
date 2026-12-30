# V-PROFILE-BINDING-RENAME: a bound profile's current name

`v-profile-binding-rename-functional.spec.ts` proves that after a profile is renamed, the Block's Profiles sheet, the Block field suggestions, the Variable Manager suggestions, a reload and the recipe export all name the profile by its new name.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- The MCP listener, turned on until restart for the recipe export and reset after the test
- The profile and its bound Test are seeded through the backend API and deleted after the test

## Steps

1. Seed a custom profile and a Test whose Log Block binds it, then rename the profile
2. Open the Test, the Block's config sheet and its Profiles sheet
3. Ask for suggestions in the Block's message field and in a new Variable Manager expression
4. Reload, then read the Test with `get_test_recipe`

## Validation

- Every place shows the new name and never the old one

# V-PROFILE-BINDING-SCROLL: long lists in the Profiles window

`v-profile-binding-scroll-functional.spec.ts` proves that Add Profile and Bound Profiles each scroll to their last row and grow and shrink with the window.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Twelve Profiles to add, eight bound ones and one Test per check are seeded through the backend API and deleted after the file

## Steps

1. Open the Block's Profiles window and search for the seeded Profiles
2. Turn the wheel over each list, then use the last row and save the Test
3. Drag the window's corner to a taller window, back, and to its smallest size

## Validation

- The last row of each list scrolls into view, whole at the opening and the smallest size; its Add button, Remove button and alias field change the saved Test
- A taller window shows more rows in both lists, a smaller one fewer, and the smallest still shows a row of each
- The search, both titles, the divider, Cancel and Done stay in view at every size
