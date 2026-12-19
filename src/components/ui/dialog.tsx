"use client"

import * as React from "react"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "@animate-ui/react/primitives/radix-ui/dialog"

import { focusRoom } from "@/components/ui/focusRoom"
import { ScrollArea } from "@/components/ui/scroll-area"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/** Below this width dialogs are bottom sheets (see index.css). */
const SHEET_MAX_WIDTH = 640
/** Height of the grab zone at the top of a sheet. */
const SHEET_HANDLE = 56

/**
 * Touch handlers that let a bottom sheet be dragged down by its top edge and
 * dismissed. The owner can keep a busy dialog open or ask about unsaved work.
 */
function useSheetDrag(close: () => void) {
  const drag = React.useRef<{ startY: number; startedAt: number; distance: number } | null>(null)

  const release = (element: HTMLElement) => {
    const distance = drag.current?.distance ?? 0
    drag.current = null
    element.style.removeProperty("translate")
    if (distance && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      element.animate([{ translate: `0 ${distance}px` }, { translate: "0 0" }], {
        duration: 180, easing: "ease-out",
      })
    }
  }

  return {
    onTouchStart(event: React.TouchEvent<HTMLDivElement>) {
      if (window.innerWidth >= SHEET_MAX_WIDTH || event.touches.length !== 1) return
      const element = event.currentTarget
      const touch = event.touches[0]
      if (touch.clientY - element.getBoundingClientRect().top > SHEET_HANDLE) return
      if (event.target instanceof Element && event.target.closest("[data-slot=scroll-area], button, a, input, textarea, select, [role='tab']")) return
      drag.current = { startY: touch.clientY, startedAt: event.timeStamp, distance: 0 }
    },
    onTouchMove(event: React.TouchEvent<HTMLDivElement>) {
      const state = drag.current
      if (!state) return
      if (event.touches.length !== 1) {
        release(event.currentTarget)
        return
      }
      state.distance = Math.max(0, event.touches[0].clientY - state.startY)
      event.currentTarget.style.translate = `0 ${state.distance}px`
    },
    onTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
      const state = drag.current
      if (!state) return
      const speed = state.distance / Math.max(1, event.timeStamp - state.startedAt)
      release(event.currentTarget)
      if (state.distance > 120 || (state.distance > 40 && speed > 0.6)) close()
    },
    onTouchCancel(event: React.TouchEvent<HTMLDivElement>) {
      if (!drag.current) return
      release(event.currentTarget)
    },
  }
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  flush = false,
  onInteractOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  flush?: boolean
}) {
  const closeRef = React.useRef<HTMLButtonElement>(null)
  const sheetDrag = useSheetDrag(() => closeRef.current?.click())

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        {...sheetDrag}
        data-slot="dialog-content"
        onInteractOutside={(event) => {
          // A call on screen is not "outside": using it must not close the window under it.
          if (event.target instanceof Element && event.target.closest('[data-call-screen]')) event.preventDefault()
          onInteractOutside?.(event)
        }}
        className={cn(
          "fixed top-[50%] left-[50%] z-50 flex flex-col max-h-[calc(100dvh-1rem)] w-full max-w-[calc(100%-2rem)] overflow-hidden translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background shadow-lg outline-none sm:max-w-lg",
          !flush && "modal-padding",
          className
        )}
        {...props}
      >
        {children}
        {/* Lets the drag-to-dismiss gesture close the dialog the same way the button does. */}
        <DialogPrimitive.Close ref={closeRef} tabIndex={-1} aria-hidden="true" className="hidden" />
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute top-3 end-3 flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/15 focus-visible:text-foreground disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">{t('Close')}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex min-w-0 shrink-0 flex-col gap-2 text-center sm:text-start", className)}
      {...props}
    />
  )
}

/** Position absolute descendants (including hidden form controls) inside the scroller. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <ScrollArea asChild data-modal-scroll="" className="flex-auto">
      <div
        data-slot="dialog-body"
        className={cn("relative overscroll-contain scroll-py-2", focusRoom(className), className)}
        {...props}
      />
    </ScrollArea>
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex min-w-0 shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{t('Close')}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("min-w-0 max-w-full wrap-anywhere text-lg leading-tight font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
