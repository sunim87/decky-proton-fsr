import { watchWrites } from "../config/writeRecord";

// A log clear changes no INI keys, but a newly opened report for the same
// game can already be showing the contents that are about to disappear.
const cleared = "decky-optiscaler:log-cleared";
export function logCleared(path: string) {
  window.dispatchEvent(new CustomEvent(cleared, { detail: path }));
}

export function watchMonitor(path: string, refresh: () => void) {
  const onClear = (event: Event) => {
    if ((event as CustomEvent<string>).detail === path) refresh();
  };
  window.addEventListener(cleared, onClear);
  // Advanced options share the settings queue with other open panels.
  const stop = watchWrites(path, {}, (_, __, event) => {
    if (event && (!("batch" in event) || event.confirmed.some(item => item.section === "Log"))) refresh();
  });
  return () => {
    stop();
    window.removeEventListener(cleared, onClear);
  };
}
