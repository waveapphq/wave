/** The server's end of the page's live connection, for the real WebSocket client. */

import { act } from '@testing-library/react'
import { useWebSocketStore } from '@/features/workbench/stores/websocket-store'

type Frame = Record<string, unknown>

let sockets: FakeSocket[] = []
let holdsConfirmations = false
let refuses = false
let holdsOpening = false

class FakeSocket {
  readyState = 0
  sent: Frame[] = []
  onopen: (() => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null

  constructor() {
    sockets.push(this)
    queueMicrotask(() => {
      if (refuses) this.close(1006)
      else if (!holdsOpening) this.open()
    })
  }

  open(): void {
    if (this.readyState !== 0) return
    this.readyState = 1
    this.onopen?.()
  }

  send(raw: string): void {
    const frame = JSON.parse(raw) as Frame
    this.sent.push(frame)
    if (frame.type === 'subscribe' && !holdsConfirmations) this.receive({ type: 'subscribed', topic: frame.topic })
  }

  receive(frame: Frame): void {
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(frame) }))
  }

  close(code = 1000): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code, reason: '' })
  }
}

const live = () => sockets[sockets.length - 1]

/** The topics asked for on the connection of this moment, oldest first. */
export const askedTopics = () => live().sent.filter((frame) => frame.type === 'subscribe').map((frame) => frame.topic)

/** The topics the page let go of on the connection of this moment, oldest first. */
export const releasedTopics = () => live().sent.filter((frame) => frame.type === 'unsubscribe').map((frame) => frame.topic)

/** Keeps every confirmation back until `confirm` gives it. */
export function holdConfirmations(): void {
  holdsConfirmations = true
}

export function confirm(...topics: string[]): void {
  for (const topic of topics) live().receive({ type: 'subscribed', topic })
}

/** Sends one event of a topic to the page. */
export async function sendEvent(topic: string, payload: Frame): Promise<void> {
  await act(async () => {
    live().receive({ type: 'event', topic, payload })
    await Promise.resolve()
  })
}

/** Cuts the connection; `reconnect` lets the page join again. */
export function cutConnection(): void {
  refuses = true
  act(() => live().close(1006))
}

/** Needs fake timers: the page waits before it joins again. */
export async function reconnect(advance: (ms: number) => Promise<unknown>): Promise<void> {
  refuses = false
  await act(async () => {
    for (let waited = 0; waited < 20_000 && !useWebSocketStore.getState().isConnected; waited += 100) await advance(100)
  })
}

export async function openConnection(): Promise<void> {
  sockets = []
  holdsConfirmations = false
  refuses = false
  holdsOpening = false
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket
  await act(async () => useWebSocketStore.getState().connect())
}

/** Every connection from here on fails, until `reconnect` lets the page join. */
export function refuseConnections(): void {
  refuses = true
}

/** Another part of the page connects, and the connection stays on its way until `finishConnection`. */
export function beginConnection(): void {
  holdsOpening = true
  act(() => void useWebSocketStore.getState().connect())
}

export async function finishConnection(): Promise<void> {
  holdsOpening = false
  await act(async () => live().open())
}

export async function dropConnection(): Promise<void> {
  await act(async () => useWebSocketStore.getState().disconnect())
}
