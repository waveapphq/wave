# V-FILE-PATH-HINTS: file field hints and path help

`v-file-path-hints.spec.ts`. The empty file fields of K8s Copy and SFTP Upload
show the shared file field hint, and the info badges of K8s Copy, SFTP Delete
and Move, and the TLS rows of HTTP Client, SQL and OpenSearch name the WAVE
host, the refused paths and where a relative path starts (REQ-3.4.2.2,
REQ-3.4.3.12).

## Prerequisites

- Backend and frontend running (the worker's stack ports)
- No seeded data: each test drops its Block from the palette on an empty
  workbench
- No environment, no run: every assertion is on the open sheet

## Steps

1. Drop a K8s Copy Block and open its window; read Target Path on From Pod,
   pick To Pod and read Source Path; hover the Direction, Target Path and
   Source Path info badges
2. Drop an SFTP Block and open its window; read Upload Source; pick Delete
   and hover the Path badge, pick Move and hover the Source badge
3. Drop an HTTP Client, a SQL and an OpenSearch Block in turn, open TLS /
   Certificates (on SQL, tick TLS) and hover the CA Certificate, Client
   Certificate and Client Key badges

## Validation

- **Read hint:** K8s Copy Source Path on To Pod and SFTP Upload Source are
  empty with the placeholder `testdata://…, artifact://…, or a path`
- **Write hint:** K8s Copy Target Path on From Pod is empty with the
  placeholder `artifact://…, or a path`
- **K8s Copy help:** Direction reads `Which way the file moves: out of the pod
  onto the WAVE host, or from the WAVE host into the pod.`; Source Path (To
  Pod) and Target Path (From Pod) say "on the WAVE host", Target Path followed
  by the name byte sentence
- **SFTP help:** Delete Path names `empty, ., .., ~ or /` and folders above
  home; Move Source says a path that names the account's home, a folder above
  it or the server root is refused; both end with the name byte sentence
- **TLS help:** on all three Blocks, CA Certificate, Client Certificate and
  Client Key each name `testdata:// or artifact:// file` and say `a relative
  path starts at the home folder of the account the block runs as`
