# V-PROFILE-FORM-STATE: the profile form keeps its input

`v-profile-form-state-functional.spec.ts` proves that Create and Edit Profile keep every typed value while a notification shows and leaves, and that picking an environment clears the environment list's search.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- The notification is the start-up host key policy read failing, held until the form is filled
- Environments and profiles are created under run-unique names and deleted after each test

## Steps

1. Hold a failing policy read, open the form and type
2. Release the read: the notification shows, then leaves by itself
3. For the search: type in the environment list, pick one, reopen the list

## Validation

- Name, Description, parameters and values stay as typed, while the notification shows and after it leaves
- The reopened environment list has an empty search and lists every environment
