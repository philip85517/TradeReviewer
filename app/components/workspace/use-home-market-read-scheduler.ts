import { useEffect, useMemo } from "react";
import { createHomeMarketReadScheduler, type HomeMarketReadScheduler } from "../../lib/market/home-market-read-scheduler";

function createBinding(owner: object) {
  let current: HomeMarketReadScheduler | undefined;
  const facade: HomeMarketReadScheduler = {
    read: (key, task, signal, priority) => current
      ? current.read(key, task, signal, priority)
      : Promise.reject(new DOMException("行情读取调度器已释放", "AbortError")),
    pauseBackground: () => current?.pauseBackground() ?? (() => {}),
    dispose: () => { const instance = current; current = undefined; instance?.dispose(); },
  };
  return {
    owner,
    facade,
    setup: () => {
      const instance = createHomeMarketReadScheduler({ concurrency: 4, interactiveReserve: 1 });
      current = instance;
      return () => {
        if (current === instance) current = undefined;
        instance.dispose();
      };
    },
  };
}

/** A facade belongs to one owner; each committed effect setup owns one core. */
export function useHomeMarketReadScheduler(owner: object): HomeMarketReadScheduler {
  const binding = useMemo(() => createBinding(owner), [owner]);
  useEffect(() => binding.setup(), [binding]);
  return binding.facade;
}
