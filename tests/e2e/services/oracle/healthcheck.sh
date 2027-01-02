#!/bin/bash
# Healthy once the image check passes and a verified TCPS login runs the seed procedure.
healthcheck.sh >/dev/null 2>&1 || exit 1
out=$(sqlplus -s -L 'wave/"sql-secret"@tcps://localhost:1521/FREEPDB1?ssl_server_dn_match=on' <<'SQL'
SET HEADING OFF FEEDBACK OFF PAGESIZE 0 VERIFY OFF
VARIABLE total NUMBER
VARIABLE label VARCHAR2(16)
EXEC wave_add(a => 2, b => 3, total => :total, label => :label)
SELECT :total || '|' || :label FROM dual;
EXIT
SQL
) || exit 1
[ "$(echo "$out" | tr -d '[:space:]')" = "5|sum" ]
