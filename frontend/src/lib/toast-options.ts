/**
 * Toast payload contract: the data any caller hands to the toast API.
 */

export type ToastVariant = 'success' | 'error' | 'warning' | 'info'

/** An action opens a page when it has an address, else it does something. */
export type ToastAction = { label: string; dismissOnAction?: boolean } & (
  | { href: string; onClick?: never }
  | { onClick: () => void; href?: never }
)

export interface ToastOptions {
  id?: string
  title?: string
  message: string
  variant: ToastVariant
  duration?: number
  action?: ToastAction
}
