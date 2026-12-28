"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Warns, without blocking the save, when Content would not be due before Design. That only matters for Content → Design
 * posts: Content + Design posts start both teams at once, and Design only posts have no Content task.
 * Reads the two lead time inputs of the form it is placed in, so it fits both the Add and the Edit layout.
 */
export function LeadTimeWarning({ initial = false }: { initial?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(initial);

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const check = () => {
      const data = new FormData(form);
      const content = String(data.get("contentLeadTimeDays") ?? "");
      const design = String(data.get("designLeadTimeDays") ?? "");
      setShow(content !== "" && design !== "" && Number(content) <= Number(design));
    };
    // The fields only hold their new values once the reset event has finished.
    const afterReset = () => setTimeout(check);
    form.addEventListener("input", check);
    form.addEventListener("reset", afterReset);
    return () => {
      form.removeEventListener("input", check);
      form.removeEventListener("reset", afterReset);
    };
  }, []);

  return (
    <div ref={ref} role="status" className={show ? "basis-full text-xs font-medium text-gs-red" : "hidden"}>
      {show &&
        "Content is normally due before Design. With these numbers, a Content → Design post would have Design due on the same day as Content or earlier. You can still save."}
    </div>
  );
}
