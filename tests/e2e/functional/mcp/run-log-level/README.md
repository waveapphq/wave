# V-MCP-RUN-LOG-LEVEL: Reports over MCP at Any Run Log Level

## Prerequisites

- The report cases start their own backend with its own MCP port, so the shared stack stays at INFO
- The Parser case enables the stack's MCP endpoint until restart and resets it

## Steps

1. With Run Log Level INFO, then FATAL, run a Test of a DEBUG Log, a Delay and a failing Log through `start_execution`
2. Read `get_run_report` and `get_failure_report`
3. Read `get_block` for the JSON and XML Parsers

## Validation

- Every Block has a start, an end and a duration, the Delay its real one; the failed Block's error is in both reports
- The report's lines hold no DEBUG line, and none at all at FATAL
- The `queries` text says what each query name becomes in both output modes
