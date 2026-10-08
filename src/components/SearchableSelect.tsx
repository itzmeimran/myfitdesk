"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronIcon, ConfirmIcon, SearchIcon } from "@/core/ui/icons";

export type SearchableSelectOption = {
  value: string;
  label: string;
  hint?: string;
  /** A short value, such as a price, aligned at the right of the option and trigger. */
  trailingText?: string;
};

/**
 * A filter-as-you-type sibling of `Select.tsx`, for a list too long to
 * scan by eye (e.g. picking one staff member out of a whole roster).
 * `Select.tsx` only supports single-letter typeahead-jump, not narrowing the
 * visible list — this component is the same trigger/portal/keyboard shape,
 * with a real text filter box at the top of the popover.
 *
 * By default it filters the caller’s options in memory. Remote search
 * delegates queries through onSearchChange and renders the options returned
 * by the caller, while retaining the shared keyboard and portal controls.
 */
export function SearchableSelect({
  name,
  options,
  defaultValue = "",
  value: controlledValue,
  onChange,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyMessage = "Nothing to choose from yet.",
  noResultsMessage = "No matches.",
  required,
  requiredMessage = "Choose an option.",
  invalid: externalInvalid = false,
  disabled,
  "aria-label": ariaLabel,
  className = "",
  allowCustomValue = false,
  onSearchChange,
  remoteSearch = false,
}: {
  name?: string;
  options: readonly SearchableSelectOption[];
  defaultValue?: string;
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  noResultsMessage?: string;
  required?: boolean;
  requiredMessage?: string;
  invalid?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
  /** Cities and other open-ended lists can offer a typed value alongside suggestions. */
  allowCustomValue?: boolean;
  /** Optional remote search, retaining the shared portal and keyboard controls. */
  onSearchChange?: (query: string) => void;
  remoteSearch?: boolean;
}) {
  const isControlled = controlledValue !== undefined;
  const [innerValue, setInnerValue] = useState(defaultValue);
  const value = isControlled ? controlledValue : innerValue;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [invalid, setInvalid] = useState(false);
  const [position, setPosition] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const hiddenInputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const filtered = useMemo(() => {
    if (remoteSearch) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const matches = options.filter((o) => o.label.toLowerCase().includes(q));
    if (allowCustomValue && !options.some((o) => o.value.toLowerCase() === q)) matches.push({ value: query.trim(), label: `Use “${query.trim()}”` });
    return matches;
  }, [options, query, allowCustomValue, remoteSearch]);

  useEffect(() => {
    if (open) onSearchChange?.(query);
  }, [open, query, onSearchChange]);

  const selected: SearchableSelectOption | null = options.find((o) => o.value === value) ?? (allowCustomValue && value ? { value, label: value } : null);
  const hasInvalid = invalid || externalInvalid;

  const commit = useCallback(
    (next: string) => {
      if (!isControlled) setInnerValue(next);
      onChange?.(next);
      setInvalid(false);
    },
    [isControlled, onChange],
  );

  useEffect(() => {
    const form = hiddenInputRef.current?.form;
    if (!form || isControlled) return;
    const onReset = () => {
      setInnerValue(defaultValue);
      setInvalid(false);
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [defaultValue, isControlled]);

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const wanted = Math.min(320, options.length * 40 + 56);
    const below = spaceBelow >= Math.min(wanted, 200) || spaceBelow >= spaceAbove;
    setPosition({
      left: rect.left,
      width: rect.width,
      ...(below ? { top: rect.bottom + gap } : { bottom: window.innerHeight - rect.top + gap }),
      maxHeight: Math.max(160, Math.min(320, below ? spaceBelow : spaceAbove)),
    });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popupRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  // A fresh popover opens with no filter and re-focuses the search box —
  // the whole point of opening is to type and narrow.
  function openList() {
    if (disabled) return;
    setQuery("");
    setActiveIndex(-1);
    setOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function pick(index: number) {
    const option = filtered[index];
    if (!option) return;
    commit(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const last = filtered.length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex((i) => Math.min(last, i + 1));
        return;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
        return;
      case "Enter":
        e.preventDefault();
        pick(activeIndex >= 0 ? activeIndex : 0);
        return;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      case "Tab":
        setOpen(false);
        triggerRef.current?.focus();
        return;
    }
  }

  return (
    <div className={`relative min-w-0 flex flex-col gap-1 font-body font-normal normal-case tracking-normal ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel ?? placeholder}
        aria-invalid={hasInvalid || undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openList();
          }
        }}
        className={`flex min-h-[42px] w-full items-center justify-between gap-2 border-[1.5px] bg-paper px-3 py-2.5 text-left text-[14px] leading-5 outline-none transition-colors disabled:opacity-60 ${
          hasInvalid ? "border-accent" : open ? "border-ink" : "border-line hover:border-mute3 focus-visible:border-ink"
        }`}
      >
        <span className={`min-w-0 flex-1 break-words ${selected ? "font-semibold text-ink" : "font-normal text-mute"}`}>
          {selected ? selected.label : placeholder}
        </span>
        {selected?.trailingText ? (
          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{selected.trailingText}</span>
        ) : null}
        <ChevronIcon size={15} aria-hidden className={`flex-shrink-0 text-mute transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      <input
        ref={hiddenInputRef}
        name={name}
        value={value}
        required={required}
        disabled={disabled}
        onChange={() => {}}
        onInvalid={(e) => {
          e.preventDefault();
          setInvalid(true);
          triggerRef.current?.focus();
        }}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 h-px w-px opacity-0"
      />

      {hasInvalid ? <span className="text-[11px] font-medium text-accent">{requiredMessage}</span> : null}

      {open && position
        ? createPortal(
            <div data-form-control-popup=""
              ref={popupRef}
              style={{
                position: "fixed",
                left: position.left,
                width: position.width,
                top: position.top,
                bottom: position.bottom,
              }}
              className="fade-in z-[55] flex flex-col border-[1.5px] border-ink bg-paper font-body font-normal normal-case tracking-normal antialiased shadow-[0_10px_28px_-12px_rgba(27,21,18,0.45)]"
            >
              <div className="flex items-center gap-2 border-b-[1.5px] border-line px-2.5 py-2">
                <SearchIcon size={14} aria-hidden className="flex-shrink-0 text-mute" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={onSearchKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={open}
                  aria-controls={listId}
                  aria-activedescendant={activeIndex >= 0 && activeIndex < filtered.length ? optionId(activeIndex) : undefined}
                  className="min-w-0 flex-1 bg-transparent text-[14px] leading-5 outline-none placeholder:text-mute"
                />
              </div>
              <ul
                ref={listRef}
                id={listId}
                role="listbox"
                aria-label={ariaLabel ?? placeholder}
                style={{ maxHeight: Math.max(80, position.maxHeight - 40) }}
                className="overflow-y-auto overscroll-contain py-1"
              >
                {options.length === 0 && filtered.length === 0 ? (
                  <li className="px-3 py-4 text-center text-[12px] text-mute">{emptyMessage}</li>
                ) : filtered.length === 0 ? (
                  <li className="px-3 py-4 text-center text-[12px] text-mute">{noResultsMessage}</li>
                ) : (
                  filtered.map((option, i) => {
                    const isSelected = option.value === value;
                    const isActive = i === activeIndex;
                    return (
                      <li
                        key={option.value}
                        id={optionId(i)}
                        data-index={i}
                        role="option"
                        aria-selected={isSelected}
                        onPointerDown={(e) => e.preventDefault()}
                        onPointerMove={() => setActiveIndex(i)}
                        onClick={() => pick(i)}
                        className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-[14px] leading-5 ${
                          isActive ? "bg-sand" : ""
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="break-words font-semibold text-ink">{option.label}</span>
                          {option.hint ? <span className="break-words text-[12px] font-normal leading-5 text-mute">{option.hint}</span> : null}
                        </span>
                        {option.trailingText || isSelected ? (
                          <span className="inline-flex shrink-0 items-center gap-2">
                            {isSelected ? <ConfirmIcon size={14} aria-hidden className="flex-shrink-0 text-accent" /> : null}
                            {option.trailingText ? <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{option.trailingText}</span> : null}
                          </span>
                        ) : null}
                      </li>
                    );
                  })
                )}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
