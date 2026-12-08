# V-MCP-PROFILE-TYPES: profile types over MCP

`v-mcp-profile-types-functional.spec.ts` proves `create_profile` keeps extra fields on a typed profile, refuses an ssh port outside 1 to 65535, checks `config` when environment values come with it, and seals a declared secret sent with `secret: false`. `v-mcp-update-profile-type-functional.spec.ts` proves `update_profile` changes a type only to custom and lets a profile in use take an added parameter and a conversion while refusing a removal.

## Prerequisites

- Backend running (standard functional-stack ports)
- The MCP listener, turned on until restart and reset after each test
- Profiles and bound Tests are seeded through the backend API and deleted after each test

## Steps

1. Call the tool through the MCP endpoint
2. Read the stored profile back through `GET /profiles/{id}` and the store files

## Validation

- Refusals carry the exact problem text; accepted profiles hold the values sent
- Declared secrets read masked and no store file holds them in plain text
