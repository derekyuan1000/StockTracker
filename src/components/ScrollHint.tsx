import { useEffect, useRef, useState, type ReactNode } from "react";

/** Lets a wide table scroll sideways, and says so while there's more to the right. */
export function ScrollHint({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    el.addEventListener("scroll", check, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", check);
    };
  }, []);

  return (
    <div>
      <div ref={ref} className="overflow-x-auto [&>div]:overflow-visible">
        {children}
      </div>
      <p
        aria-hidden="true"
        className={`px-6 py-2 text-right text-[13px] text-text-muted ${more ? "" : "hidden"}`}
      >
        Scroll sideways for more columns
      </p>
    </div>
  );
}
