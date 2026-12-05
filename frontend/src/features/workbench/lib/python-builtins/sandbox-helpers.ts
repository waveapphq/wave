/** WAVE helpers the expression sandbox defines that Python has no builtin for (REQ-3.1.3.13). */

import type { PythonBuiltin } from './types'
import { builtin } from './types'

export const SANDBOX_HELPER_BUILTINS: PythonBuiltin[] = [
  builtin(
    'avg',
    'avg(iterable)',
    'Average of the non-empty items; empty (null) when no item is left.',
    'math',
    { returns: 'float' },
  ),
]
