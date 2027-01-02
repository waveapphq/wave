# V-SSH-HOST-POLICY-REREAD: the host key policy after a failed start-up read

`v-ssh-host-policy-reread-functional.spec.ts` proves that after the start-up host key policy read fails, a newly placed SSH Session Open still takes the admin's default host key action: once the connection to WAVE comes back, and after the SSH Hosts page read the policy.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Changes the stack-wide host key policy, so it runs in the destructive project; the network settings are reset before and after each test

## Steps

1. Set the default host key action to Strict through the API
2. Load the app while the policy read fails (every backend call answering 502, or the policy read alone failing)
3. Let the connection come back by itself, or open Settings > Network > SSH Hosts from the sidebar
4. Open the Workbench from the sidebar and drop an SSH Session Open

## Validation

- The `Could Not Load Host Key Policy` notification shows at start
- The policy is read again once the connection comes back
- The placed Block's Host Key Verification reads Strict
