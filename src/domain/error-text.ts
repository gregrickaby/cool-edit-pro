/** The text to show for anything a `catch` or a rejected promise gives. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
