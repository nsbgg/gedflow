import { useLayoutEffect, useRef, type ReactNode, type SelectHTMLAttributes } from "react";
import { mountSearchableSelect, type SearchableSelectController } from "./searchable-select-dom";

type Props = SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode; searchable?: boolean };

export function SearchableSelect({ children, searchable = true, ...props }: Props) {
  const selectRef = useRef<HTMLSelectElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<SearchableSelectController | null>(null);

  useLayoutEffect(() => {
    if (!selectRef.current || !wrapperRef.current) return;
    widgetRef.current = mountSearchableSelect(selectRef.current, wrapperRef.current, { searchable });
    return () => { widgetRef.current?.destroy(); widgetRef.current = null; };
  }, [searchable]);

  useLayoutEffect(() => { widgetRef.current?.sync(); });

  return <div className="searchable-select" ref={wrapperRef}><select {...props} ref={selectRef}>{children}</select></div>;
}
