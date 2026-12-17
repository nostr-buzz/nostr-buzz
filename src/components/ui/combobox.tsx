import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { CheckIcon, ChevronDownIcon, Loader2Icon, SearchIcon } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface ComboboxOption<T extends string = string> {
  value: T
  label: string
  /** A quieter second line, such as what the choice does. */
  description?: string
  icon?: React.ReactNode
  disabled?: boolean
  /** More words that find it in the search, such as a language's own name. */
  keywords?: string[]
}

export interface ComboboxProps<T extends string> {
  value: T | undefined
  onValueChange: (value: T) => void
  options: readonly ComboboxOption<T>[]
  /** Shown while nothing is chosen. */
  placeholder?: string
  /** A search field above the options. On by default from eight of them. */
  searchable?: boolean
  searchPlaceholder?: string
  /** Before the chosen option's label, when the option has no icon of its own. */
  icon?: React.ReactNode
  disabled?: boolean
  /** A change is under way: the trigger shows a spinner and waits. */
  busy?: boolean
  size?: "sm" | "default" | "lg"
  id?: string
  title?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-describedby"?: string
  "aria-invalid"?: boolean
  className?: string
  contentClassName?: string
  align?: "start" | "center" | "end"
  /** Opened and closed, for a parent that keeps its own panel up meanwhile. */
  onOpenChange?: (open: boolean) => void
}

const SEARCH_FROM = 8

/** Letters compared the way people type them: no accents, any case, Arabic and Persian letter forms alike. */
function fold(text: string) {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .toLocaleLowerCase()
}

/** cmdk tells options apart by this string, so it must be unique even when labels repeat. */
const keyOf = (option: ComboboxOption) => `${option.value}\u0000${option.label}`

const triggerSize = {
  sm: "h-9 rounded-lg px-2.5 text-sm",
  default: "min-h-11 rounded-xl px-3 text-sm",
  lg: "min-h-12 rounded-xl px-3.5 text-base",
} as const

/**
 * The app's own choice list, in place of a browser select: the chosen option with its icon, and
 * a panel of options that can be searched, typed into and walked with the arrow keys.
 */
function Combobox<T extends string>({
  value,
  onValueChange,
  options,
  placeholder,
  searchable,
  searchPlaceholder,
  icon,
  disabled,
  busy,
  size = "default",
  id,
  title,
  className,
  contentClassName,
  align = "start",
  onOpenChange,
  ...aria
}: ComboboxProps<T>) {
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")
  // The option the keyboard is on, by cmdk's own id for it.
  const [active, setActive] = React.useState("")
  // cmdk names its own list: the trigger points at it once it is open.
  const [list, setList] = React.useState<{ id?: string; label?: string }>({})
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const commandRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const typed = React.useRef({ text: "", at: 0 })

  const selected = options.find((option) => option.value === value)
  const withSearch = searchable ?? options.length >= SEARCH_FROM
  const words = React.useMemo(
    () => new Map(options.map((option) => [keyOf(option), fold([option.label, option.description ?? "", ...(option.keywords ?? [])].join(" "))])),
    [options],
  )

  const change = (next: boolean) => {
    if (next && (disabled || busy)) return
    if (next) {
      setSearch("")
      setActive(selected ? keyOf(selected) : "")
      // The list is called what the field is called, from aria-label or its <label>.
      setList({ label: aria["aria-label"] ?? triggerRef.current?.labels?.[0]?.textContent?.trim() })
    }
    setOpen(next)
    onOpenChange?.(next)
  }

  const choose = (option: ComboboxOption<T>) => {
    if (option.disabled) return
    change(false)
    if (option.value !== value) onValueChange(option.value)
  }

  // Without a search field, letters jump to the option they start, as in a browser's list.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (withSearch || event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return
    const now = event.timeStamp
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + fold(event.key), at: now }
    const enabled = options.filter((option) => !option.disabled)
    const start = Math.max(0, enabled.findIndex((option) => keyOf(option) === active))
    const ordered = [...enabled.slice(start + (typed.current.text.length === 1 ? 1 : 0)), ...enabled.slice(0, start + 1)]
    const match = ordered.find((option) => fold(option.label).startsWith(typed.current.text))
    if (match) {
      event.preventDefault()
      setActive(keyOf(match))
    }
  }

  // The chosen option starts in view, not below the fold of a long list.
  React.useLayoutEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const root = commandRef.current
      root?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" })
      const id = root?.querySelector("[cmdk-list]")?.id
      if (id) setList((current) => (current.id === id ? current : { ...current, id }))
    })
    return () => cancelAnimationFrame(frame)
  }, [open, active])

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          title={title}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? list.id : undefined}
          aria-busy={busy || undefined}
          disabled={disabled}
          data-slot="combobox-trigger"
          data-placeholder={selected ? undefined : ""}
          {...aria}
          className={cn(
            "group/combobox flex w-full min-w-0 items-center gap-2.5 border border-input bg-background text-start font-normal text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none",
            "hover:border-foreground/25 hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-expanded:border-ring/60 aria-expanded:bg-accent/40",
            "dark:bg-input/30 dark:hover:bg-input/50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
            triggerSize[size],
            className,
          )}
        >
          {(selected?.icon ?? icon) && (
            <span aria-hidden="true" className="grid shrink-0 place-items-center text-muted-foreground">
              {selected?.icon ?? icon}
            </span>
          )}
          <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
            {selected?.label ?? placeholder ?? t("Choose…")}
          </span>
          {busy ? (
            <Loader2Icon aria-hidden="true" className="text-muted-foreground motion-safe:animate-spin" />
          ) : (
            <ChevronDownIcon
              aria-hidden="true"
              className="text-muted-foreground transition-transform duration-200 group-aria-expanded/combobox:rotate-180 motion-reduce:transition-none"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={6}
        collisionPadding={8}
        data-slot="combobox-content"
        onOpenAutoFocus={(event) => {
          // Keys reach the list from its own root. The search field takes focus only where it
          // won't push a keyboard up over the options it is meant to narrow.
          event.preventDefault()
          const fine = window.matchMedia("(pointer: fine)").matches
          ;(withSearch && fine ? inputRef.current : commandRef.current)?.focus({ preventScroll: true })
        }}
        className={cn(
          "z-[130] flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) min-w-56 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl p-0 shadow-lg",
          contentClassName,
        )}
      >
        <CommandPrimitive
          ref={commandRef}
          value={active}
          onValueChange={setActive}
          loop
          shouldFilter={withSearch}
          filter={(item, query) => (words.get(item)?.includes(fold(query.trim())) ? 1 : 0)}
          onKeyDown={onKeyDown}
          className="flex min-h-0 flex-1 flex-col outline-none"
        >
          {withSearch && (
            <div className="flex items-center gap-2 border-b px-3">
              <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <CommandPrimitive.Input
                ref={inputRef}
                value={search}
                onValueChange={setSearch}
                placeholder={searchPlaceholder ?? t("Search")}
                className="h-11 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          )}
          <ScrollArea asChild>
            <CommandPrimitive.List label={list.label} className="max-h-80 scroll-py-1.5 p-1.5">
              <CommandPrimitive.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t("Nothing found")}
              </CommandPrimitive.Empty>
              {options.map((option) => {
                const chosen = option.value === value
                return (
                  <CommandPrimitive.Item
                    key={keyOf(option)}
                    value={keyOf(option)}
                    disabled={option.disabled}
                    onSelect={() => choose(option)}
                    data-chosen={chosen || undefined}
                    className={cn(
                      "relative flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm outline-none select-none",
                      "data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50",
                      "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
                    )}
                  >
                    {option.icon && (
                      <span aria-hidden="true" className={cn("grid shrink-0 place-items-center", chosen ? "text-primary" : "text-muted-foreground")}>
                        {option.icon}
                      </span>
                    )}
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className={cn("truncate", chosen && "font-medium")}>{option.label}</span>
                      {option.description && (
                        <span className="line-clamp-2 text-xs text-muted-foreground">{option.description}</span>
                      )}
                    </span>
                    <CheckIcon
                      aria-hidden="true"
                      className={cn("text-primary transition-opacity duration-150", chosen ? "opacity-100" : "opacity-0")}
                    />
                  </CommandPrimitive.Item>
                )
              })}
            </CommandPrimitive.List>
          </ScrollArea>
        </CommandPrimitive>
      </PopoverContent>
    </Popover>
  )
}

export { Combobox }
