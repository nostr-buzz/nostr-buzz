"use client"

import type { ComponentProps } from "react"
import { Switch as SwitchPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

type SwitchSize = "default" | "sm"

const track = "group/switch inline-flex shrink-0 items-center rounded-full border-2 border-zinc-600 bg-zinc-600 p-0.5 align-middle motion-safe:transition-colors dark:border-zinc-400 data-[state=checked]:border-amber-800 data-[state=checked]:bg-primary dark:data-[state=checked]:border-primary forced-colors:border-[ButtonText] forced-colors:data-[state=checked]:border-[Highlight]"
const sizes = { default: "h-6 w-11", sm: "h-5 w-9" }

function SwitchThumb({ size }: { size: SwitchSize }) {
  return (
    <span
      data-slot="switch-thumb"
      className={cn(
        "pointer-events-none block rounded-full bg-white shadow-xs motion-safe:transition-transform group-data-[state=checked]/switch:bg-primary-foreground forced-colors:bg-[ButtonText] forced-colors:group-data-[state=checked]/switch:bg-[Highlight]",
        size === "default"
          ? "size-4 group-data-[state=checked]/switch:translate-x-5 rtl:group-data-[state=checked]/switch:-translate-x-5"
          : "size-3 group-data-[state=checked]/switch:translate-x-4 rtl:group-data-[state=checked]/switch:-translate-x-4"
      )}
    />
  )
}

/** For rows that already own the keyboard interaction and announce their checked state. */
function SwitchIndicator({ checked, size = "default" }: { checked: boolean; size?: SwitchSize }) {
  return (
    <span aria-hidden="true" data-state={checked ? "checked" : "unchecked"} className={cn(track, sizes[size])}>
      <SwitchThumb size={size} />
    </span>
  )
}

function Switch({ className, size = "default", ...props }: ComponentProps<typeof SwitchPrimitive.Root> & { size?: SwitchSize }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(track, sizes[size], "peer cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-75", className)}
      {...props}
    >
      <SwitchThumb size={size} />
    </SwitchPrimitive.Root>
  )
}

export { Switch, SwitchIndicator }
