import { routerHook } from "@decky/api";
import { patchLibraryContextMenu } from "./libraryContextMenu";
import { ManagerPage } from "./components/ManagerPage";
import { QuickPanel } from "./components/QuickPanel";
import { ROUTE, openManager } from "./navigation";
import { Fsr4UpdateCard } from "./components/Fsr4UpdateCard";
import type { Fsr4UpdateState } from "./hooks/useFsr4Updates";
import { useRunningGame } from "./hooks/useRunningGame";
import type { Game } from "../steam";

export function OptiPanel({ selected, updates }: { selected?: Game | null; updates: Fsr4UpdateState }) {
  const runningGame = useRunningGame();

  // Deep-link straight to a game when the panel already knows which one, so
  // picking one does not dump the user back at the library list.
  const open = (gamePath?: string, gameName?: string, appid?: string) =>
    openManager({ path: gamePath, name: gameName, appid });

  return <QuickPanel selected={selected} runningGame={runningGame} onOpenManager={open}
    notice={<Fsr4UpdateCard state={updates} onOpenGame={open} />} />;
}

export function startOpti() {
  routerHook.addRoute(ROUTE, ManagerPage, { exact: true });
  const unpatchContextMenu = patchLibraryContextMenu();

  return () => {
    try {
      routerHook.removeRoute(ROUTE);
    } finally {
      unpatchContextMenu();
    }
  };
}
