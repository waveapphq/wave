import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { SearchIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

function Command({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
        className
      )}
      {...props}
    />
  )
}

/** The keys that press the clear button, which the list would take as a pick. */
const PRESS_KEYS = new Set(["Enter", " "])

function CommandInput({
  className,
  value,
  onValueChange,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  const [ownText, setOwnText] = React.useState("")
  const text = value ?? ownText
  const handleChange = (next: string) => {
    setOwnText(next)
    onValueChange?.(next)
  }
  return (
    <div className="p-2">
      <div
        ref={wrapperRef}
        data-slot="command-input-wrapper"
        className="flex h-9 items-center gap-3 rounded border px-3 has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-ring"
      >
        <SearchIcon className="size-4 shrink-0 text-muted" />
        <CommandPrimitive.Input
          data-slot="command-input"
          className={cn(
            "flex h-full w-full bg-transparent text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            className
          )}
          value={text}
          onValueChange={handleChange}
          {...props}
        />
        {text !== "" && (
          <button
            type="button"
            aria-label="Clear search"
            className="shrink-0 text-muted hover:text-default"
            onClick={() => {
              handleChange("")
              wrapperRef.current?.querySelector("input")?.focus()
            }}
            onKeyDown={(event) => {
              if (PRESS_KEYS.has(event.key)) event.stopPropagation()
            }}
          >
            <XIcon className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "max-h-[300px] scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain",
        className
      )}
      {...props}
    />
  )
}

function CommandEmpty({
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className="py-6 text-center text-sm"
      {...props}
    />
  )
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/** `chosen` is the stored choice; cmdk's own aria-selected is only the keyboard cursor. */
function CommandItem({
  className,
  chosen,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & { chosen?: boolean }) {
  let dataState: "checked" | "unchecked" | undefined
  if (chosen !== undefined) dataState = chosen ? "checked" : "unchecked"
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className
      )}
      {...props}
      data-state={dataState}
      aria-checked={chosen}
    />
  )
}

export {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
}
