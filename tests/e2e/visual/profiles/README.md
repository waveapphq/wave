# V-PROFILE-BINDING-ORDER-01: The sections of the Profile binding window

Verify that the Profile binding window shows Add Profile first, then a divider, then Bound Profiles (PROFILE-15).

## Prerequisites

No seed script. The spec makes two HTTP Profiles and a Test with one HTTP Request Block through the API and deletes them.

## Steps

1. Open the Test in the Workbench, open the Block's window and click "Profiles"
2. Click the add button of one Profile

## Validation

- **Order:** "Add Profile", one divider, "Bound Profiles", with and without a bound Profile
- **None bound:** "No profiles bound" under Bound Profiles
- **One bound:** its row stands under Bound Profiles and its add button is gone
