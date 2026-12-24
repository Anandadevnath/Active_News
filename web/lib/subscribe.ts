// What useSyncExternalStore listens to for values kept outside React.

/** For a value that stays the same while the page is open. */
export const noSubscribe = () => () => {};

/** For a choice saved in this browser: `changed` is the event for a change on this page, "storage" the one for another tab. */
export const subscribeToSaved = (changed: string) => (onChange: () => void) => {
  window.addEventListener(changed, onChange);
  window.addEventListener("storage", onChange);
  return () => (window.removeEventListener(changed, onChange), window.removeEventListener("storage", onChange));
};
