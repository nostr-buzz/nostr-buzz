import type { ComponentProps, KeyboardEvent, MouseEvent } from 'react';

type HapticPressProps = ComponentProps<'label'> & {
  onPress: () => void;
  disabled?: boolean;
};

/** Marks the hidden input as a native switch (`switch` is not a React prop). */
function asSwitch(input: HTMLInputElement | null) {
  input?.setAttribute('switch', '');
}

/**
 * A button you can feel on iPhone.
 *
 * iOS gives web pages no vibration, but a real tap on a native switch plays the system
 * haptic. This "button" is a label around a hidden switch, so the finger's own tap flips
 * it. Elsewhere it behaves like an ordinary button (role, focus, Enter / Space).
 */
export function HapticPress({ onPress, disabled, children, onClick, onKeyDown, ...props }: HapticPressProps) {
  const handleClick = (event: MouseEvent<HTMLLabelElement>) => {
    // The label passes the tap on to its switch; that second click is not a new press.
    if (event.target instanceof HTMLInputElement) return;
    // Wrappers such as tooltips add their own click handling.
    onClick?.(event);
    if (disabled) {
      // No haptic for a button that does nothing.
      event.preventDefault();
      return;
    }
    onPress();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLLabelElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPress();
    }
  };

  return (
    <label
      {...props}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      {children}
      <input ref={asSwitch} type="checkbox" tabIndex={-1} aria-hidden="true" className="hidden" />
    </label>
  );
}
