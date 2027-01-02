/** Keeps the open Test or View and the Function the person is inside in the address (REQ-5.2.1.5, REQ-5.2.1.25). */

import { useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { UNSAFE_DataRouterContext as DataRouterContext, useLocation, useNavigate, useNavigationType } from 'react-router-dom'

import { isFunctionAbsent } from '@/features/functions/api/functions-api'
import { fetchSharedBody, sharedDraftBody, type SharedFunctionBody } from '@/features/functions/canvas/shared-function-body'
import { openScope, takeFollowedScope, type DrillSegment } from '@/features/functions/canvas/use-drill-handler'
import { reportFunctionBodyFailure } from '@/features/functions/lib/function-body-report'
import { entityOf, placeOf, placeSearch, readPlace, type WorkbenchPlace } from '@/features/workbench/lib/workbench-place'
import { useWorkflowStore, type NodeType } from '@/features/workbench/stores/workflow-store'
import { usePageBlockStore } from '@/stores/page-block-store'

/** Marks an entry this hook wrote. */
const OWN_ENTRY = { workbenchPlace: true }

/** What a page that sends a tab here hands over: the execution to follow, whose results page it goes to at the end. */
export interface WorkbenchVisit {
  followRun?: string
}

/** The execution this tab came to follow; a reload keeps it. */
export function useFollowRun(): string | null {
  return (useLocation().state as WorkbenchVisit | null)?.followRun ?? null
}

/** True while the address is one WAVE just wrote for what is open; a reload, Back or a link opens what it names. */
export function useIsFilledIn(): boolean {
  const { state } = useLocation()
  const type = useNavigationType()
  return type !== 'POP' && (state as typeof OWN_ENTRY | null)?.workbenchPlace === true
}

/** The body of a library Function, or nothing when it cannot be read. */
async function readSharedBody(
  functionId: string,
  version: string | undefined,
  onFailure: (reason: unknown) => void,
): Promise<SharedFunctionBody | null> {
  try {
    return await fetchSharedBody(functionId, version)
  } catch (error_) {
    // A library Function that is gone opens the level above it, with no message.
    if (!isFunctionAbsent(error_)) onFailure(error_)
    return null
  }
}

/** The segments that open these Functions, up to the deepest one that is left. */
async function resolveScope(
  nodes: NodeType[],
  ids: string[],
  onFailure: (reason: unknown) => void,
): Promise<DrillSegment[]> {
  const segments: DrillSegment[] = []
  let level = nodes
  for (const id of ids) {
    const node = level.find((entry) => entry.id === id)
    if (node?.data.nodeType !== 'function') break
    const shared = node.data.functionLifecycle === 'shared'
    let body = node.data.localDefinition ?? sharedDraftBody(node.data)
    if (!body && shared && node.data.functionId) {
      body = await readSharedBody(node.data.functionId, node.data.functionVersion, onFailure)
    }
    if (!body) break
    segments.push(shared ? { nodeId: id, shared, body } : { nodeId: id })
    level = body.workflow.nodes
  }
  return segments
}

export interface UseWorkbenchAddressParams {
  /** This tab mirrors the holder and browses nothing of its own. */
  watching: boolean
  /** The question about unsaved work is open, so the address waits for its answer. */
  asking: boolean
  toastError: (message: string, title?: string) => void
}

export interface WorkbenchAddress {
  /** Names again what is on the canvas, in place. */
  putBack: () => void
  /** Call right before a Close of the person empties the canvas: it is a step of its own. */
  noteClose: () => void
}

export function useWorkbenchAddress({ watching, asking, toastError }: UseWorkbenchAddressParams): WorkbenchAddress {
  const { key, pathname, search } = useLocation()
  const followRun = useFollowRun()
  const navigate = useNavigate()
  const filledIn = useIsFilledIn()
  const entry = useMemo(() => (followRun === null ? OWN_ENTRY : { ...OWN_ENTRY, followRun }), [followRun])
  const router = useContext(DataRouterContext)?.router

  const editingTestId = useWorkflowStore((state) => state.editingTestId)
  const functionViewMode = useWorkflowStore((state) => state.functionViewMode)
  const drillPath = useWorkflowStore((state) => state.drillPath)
  const hasNodes = useWorkflowStore((state) => state.nodes.length > 0)
  const openingTestId = useWorkflowStore((state) => state.openingTestId)
  const askingDrill = useWorkflowStore((state) => state.pendingDrillAction !== null)

  // The address and the place that last agreed: whichever differs from its own is the one that moved.
  const agreed = useRef<{ address: string | null; place: string }>({ address: null, place: '' })
  const lastSearch = useRef<string | null>(null)
  const closedByHand = useRef(false)
  const loaded = useRef(false)
  // The Test or View of the address was asked about, or its load began: a place that still differs is final.
  const answered = useRef(false)
  // The address whose Functions are being read, then wait behind the question about an unsaved Block window.
  const entering = useRef<{ address: string; reading: boolean } | null>(null)

  const write = useCallback(
    (place: WorkbenchPlace, options: { replace: boolean; keepOthers: boolean }) => {
      const params = options.keepOthers ? new URLSearchParams(search) : undefined
      const next = placeSearch(place, params)
      const written = placeSearch(place)
      agreed.current = { address: written, place: written }
      entering.current = null
      answered.current = false
      if (next !== search) void navigate({ pathname, search: next }, { replace: options.replace, state: entry })
    },
    [navigate, pathname, search, entry],
  )

  const putBack = useCallback(() => {
    write(placeOf(useWorkflowStore.getState()), { replace: true, keepOthers: false })
  }, [write])

  const noteClose = useCallback(() => {
    // The View's own Close moves the address itself.
    closedByHand.current = useWorkflowStore.getState().editingTestId !== null
  }, [])

  // Opens the Functions the address names and corrects the address when one of them is gone.
  const enter = useCallback(
    (address: string, target: string[]) => {
      const entry = { address, reading: true }
      entering.current = entry
      const open = (segments: DrillSegment[]) => {
        if (entering.current !== entry) return
        entry.reading = false
        const store = useWorkflowStore.getState()
        store.requestDrill(() => {
          openScope(segments, store.functionViewMode ? 1 : 0)
          write(placeOf(useWorkflowStore.getState()), { replace: true, keepOthers: true })
        })
      }
      const { nodes, functionViewMode: view } = useWorkflowStore.getState()
      const scope = view ? (nodes[0].data.localDefinition?.workflow.nodes ?? []) : nodes
      const failed = (reason: unknown) => reportFunctionBodyFailure(toastError, reason)
      resolveScope(scope, target, failed).then(open, failed)
    },
    [toastError, write],
  )

  // The address moved: opens the Functions it names, or puts back what is open once its answer is final.
  const followAddress = useCallback(
    (named: WorkbenchPlace, here: WorkbenchPlace) => {
      const address = placeSearch(named)
      const place = placeSearch(here)
      if (entityOf(named) !== entityOf(here)) {
        // Any other address waits for its load; a failed read keeps it for its Try Again.
        const stays = entityOf(named) === '' || (answered.current && usePageBlockStore.getState().block === null)
        if (stays) write(here, { replace: true, keepOthers: entityOf(named) === '' })
        return
      }
      loaded.current = false
      answered.current = false
      if (address === place) {
        entering.current = null
        agreed.current = { address, place }
      } else if (entering.current?.address === address) {
        // Read and still not entered: the question about the unsaved Block window got Cancel.
        if (!entering.current.reading) write(here, { replace: true, keepOthers: true })
      } else if (hasNodes) {
        enter(address, named.functions)
      }
    },
    [enter, hasNodes, write],
  )

  useEffect(
    () => () => {
      entering.current = null
    },
    [],
  )

  useEffect(() => {
    const searchMoved = lastSearch.current !== search
    lastSearch.current = search
    // The address moved already and only its render is due; this run would answer for the old one.
    if (router && router.state.location.key !== key) return
    const params = new URLSearchParams(search)
    const named = readPlace(params)
    const address = placeSearch(named)

    if (watching) {
      // What the watcher opens itself makes it browse on its own first; an address WAVE filled in never does.
      if ((filledIn || !searchMoved) && address !== '') void navigate({ pathname, search: '' }, { replace: true, state: entry })
      agreed.current = { address: null, place: '' }
      entering.current = null
      return
    }
    // Read from the store: an effect that ran before this one can have started a load.
    const store = useWorkflowStore.getState()
    if (store.openingTestId !== null) {
      loaded.current = true
      answered.current = store.openingTestId === named.testId
      return
    }
    if (asking) answered.current = true
    if (asking || askingDrill || params.has('newTest')) return

    const here = placeOf(store)
    const place = placeSearch(here)

    if (address !== agreed.current.address) {
      followAddress(named, here)
      return
    }

    const byLoad = loaded.current
    const byClose = closedByHand.current
    loaded.current = false
    closedByHand.current = false
    if (place === agreed.current.place) return
    const sameEntity = entityOf(here) === entityOf(named)
    const byWave = sameEntity ? takeFollowedScope(here.functions) || byLoad : !byClose
    write(here, { replace: byWave, keepOthers: sameEntity })
  }, [
    router, navigate, key, pathname, search, filledIn, watching, asking, askingDrill, openingTestId,
    editingTestId, functionViewMode, drillPath, followAddress, write, entry,
  ])

  return { putBack, noteClose }
}
