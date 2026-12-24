/** The text of anything thrown: not everything thrown is an Error. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
