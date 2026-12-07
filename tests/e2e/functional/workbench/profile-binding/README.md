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
