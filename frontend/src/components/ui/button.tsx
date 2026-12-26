/**
 * Button Component
 *
 * REQ-5.2.1.6: Reusable UI component library
 * REQ-5.2.1.7: Modern design system with consistent styling
 *
 * Button component following design system specifications.
 */

import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type ReactElement,
} from 'react'
import { Slot } from '@radix-ui/react-slot'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'default' | 'destructive' | 'outline' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm' | 'icon-xs' | 'icon-2xs' | 'default'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  leftIcon?: ReactElement<{ className?: string }>
  rightIcon?: ReactNode
  fullWidth?: boolean
  asChild?: boolean
  /** Off for a button on a surface that changes at once, such as the left menu. */
  animateOpacity?: boolean
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
  default: 'btn-primary',
  destructive: 'btn-danger',
  outline: 'btn-secondary',
  link: 'btn-ghost underline-offset-4 hover:underline',
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'btn-sm',
  md: 'btn-md',
  lg: 'btn-lg',
  icon: 'h-9 w-9 p-0',
  'icon-sm': 'h-8 w-8 p-0',
  'icon-xs': 'h-7 w-7 p-0',
  'icon-2xs': 'h-6 w-6 p-0',
  default: 'btn-md',
}

// With no icon, the side margins cancel the width of the spinner and its 4 px gap.
const SMALL_SPINNER = 'h-2.5 w-2.5 shrink-0'
const SMALL_SPINNER_ROW = 'gap-1 -mx-[7px]'
const MEDIUM_SPINNER = 'h-3 w-3 shrink-0'
const MEDIUM_SPINNER_ROW = 'gap-1 -mx-2'

function Spinner({ className }: Readonly<{ className: string }>) {
  return (
    <svg
      data-testid="button-spinner"
      className={`animate-spin ${className}`}
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  )
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className = '',
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled = false,
      leftIcon,
      rightIcon,
      fullWidth = false,
      asChild = false,
      animateOpacity = true,
      children,
      type = 'button',
      ...props
    },
    ref
  ) => {
    const isDisabled = disabled || loading

    const classes = [
      'btn',
      'inline-flex',
      'items-center',
      'justify-center',
      'gap-2',
      'font-semibold',
      'rounded-md',
      animateOpacity
        ? 'transition-[background-color,border-color,box-shadow,opacity,transform]'
        : 'transition-[background-color,border-color,box-shadow,transform]',
      'duration-150',
      'ease-out',
      'motion-reduce:transition-none',
      'motion-reduce:duration-0',
      'focus-visible:ring-2',
      'focus-visible:ring-offset-2',
      variantClasses[variant],
      sizeClasses[size],
      fullWidth ? 'w-full' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')

    // For asChild, we don't render the button wrapper, just pass props to child
    if (asChild) {
      return (
        <Slot ref={ref} className={classes} {...props}>
          {children}
        </Slot>
      )
    }

    const isSmall = size === 'sm'
    const besideWord = loading && !leftIcon
    const busyRow = isSmall ? SMALL_SPINNER_ROW : MEDIUM_SPINNER_ROW
    const spinnerSize = leftIcon?.props.className ?? (isSmall ? SMALL_SPINNER : MEDIUM_SPINNER)

    return (
      <button
        ref={ref}
        type={type}
        className={classes}
        disabled={isDisabled}
        aria-busy={loading ? 'true' : undefined}
        {...props}
      >
        <span className={`inline-flex items-center ${besideWord ? busyRow : 'gap-2'}`}>
          {loading ? <Spinner className={spinnerSize} /> : leftIcon}
          <span data-loading-text className="inline-flex items-center gap-2">
            {children}
          </span>
          {rightIcon}
        </span>
      </button>
    )
  }
)

Button.displayName = 'Button'
