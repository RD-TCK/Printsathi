"use client";

import { useEffect } from "react";

export function DirectionalButtonController() {
  useEffect(() => {
    const updatePosition = (target: EventTarget | null, clientX: number, clientY: number) => {
      if (!(target instanceof Element)) return;
      const btn = target.closest(".btn-dir");
      if (!(btn instanceof HTMLElement)) return;
      const rect = btn.getBoundingClientRect();
      btn.style.setProperty("--btn-x", `${clientX - rect.left}px`);
      btn.style.setProperty("--btn-y", `${clientY - rect.top}px`);
    };

    const handleOver = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      const btn = event.target.closest(".btn-dir");
      if (!(btn instanceof HTMLElement)) return;
      if (event.relatedTarget instanceof Node && btn.contains(event.relatedTarget)) return;
      updatePosition(btn, event.clientX, event.clientY);
    };

    const handleOut = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      const btn = event.target.closest(".btn-dir");
      if (!(btn instanceof HTMLElement)) return;
      if (event.relatedTarget instanceof Node && btn.contains(event.relatedTarget)) return;
      updatePosition(btn, event.clientX, event.clientY);
    };

    document.addEventListener("pointerover", handleOver, { passive: true });
    document.addEventListener("pointerout", handleOut, { passive: true });

    return () => {
      document.removeEventListener("pointerover", handleOver);
      document.removeEventListener("pointerout", handleOut);
    };
  }, []);

  return null;
}
