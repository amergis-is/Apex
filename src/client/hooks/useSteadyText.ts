import { useEffect, useRef, useState } from 'react';

/** Keeps each text on screen for at least `minMs`, so a person can read a status that changes fast. */
export function useSteadyText(text: string | null, minMs = 1_500): string | null {
  const [shown, setShown] = useState(text);
  const changedAt = useRef(0);

  useEffect(() => {
    if (text === shown) return undefined;
    const show = () => {
      changedAt.current = Date.now();
      setShown(text);
    };
    const wait = changedAt.current + minMs - Date.now();
    if (wait <= 0 || shown === null || text === null) {
      show();
      return undefined;
    }
    const timer = window.setTimeout(show, wait);
    return () => window.clearTimeout(timer);
  }, [text, shown, minMs]);

  return shown;
}
