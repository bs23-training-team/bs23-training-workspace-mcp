import { cn } from "@/lib/utils";

/**
 * The dimmed area behind a dialog or a side menu, as a real button: a click closes it. It is left out of the tab order on purpose
 * (a keyboard user closes with Escape or with the close button inside), so it adds no extra tab stop.
 */
export function Scrim({ label, onClose, className }: { label: string; onClose: () => void; className?: string }) {
  return <button type="button" tabIndex={-1} aria-label={label} onClick={onClose} className={cn("absolute inset-0 h-full w-full cursor-default", className)} />;
}
