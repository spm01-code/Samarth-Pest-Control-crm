import { useEffect, useRef, useState } from "react";
import {
  HiCheck,
  HiOutlineArrowsUpDown,
  HiOutlineChevronDown,
} from "react-icons/hi2";

const SORT_OPTIONS = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
];

function SortOrderSelect({ id, value = "newest", onChange, className = "" }) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  const selectedValue = value === "oldest" ? "oldest" : "newest";
  const selectedOption =
    SORT_OPTIONS.find((opt) => opt.value === selectedValue) || SORT_OPTIONS[0];

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleSelect = (nextValue) => {
    setIsOpen(false);
    if (nextValue !== selectedValue) {
      onChange?.(nextValue);
    }
  };

  const handleTriggerKeyDown = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
      } else {
        const currentIdx = SORT_OPTIONS.findIndex(
          (opt) => opt.value === selectedValue,
        );
        const nextIdx =
          event.key === "ArrowDown"
            ? (currentIdx + 1) % SORT_OPTIONS.length
            : (currentIdx - 1 + SORT_OPTIONS.length) % SORT_OPTIONS.length;
        onChange?.(SORT_OPTIONS[nextIdx].value);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setIsOpen((prev) => !prev);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`sort-select-control relative inline-flex items-center gap-2 shrink-0 ${className}`}
    >
      <label
        htmlFor={id}
        className="text-xs font-medium text-slate-500 whitespace-nowrap select-none cursor-pointer"
        onClick={() => setIsOpen((prev) => !prev)}
      >
        Sort by
      </label>

      <div className="relative">
        <button
          id={id}
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          onKeyDown={handleTriggerKeyDown}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={`Sort by creation date: ${selectedOption.label}`}
          className={`inline-flex h-9 min-w-[146px] items-center justify-between gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-slate-700 transition-colors cursor-pointer outline-none ${
            isOpen
              ? "border-slate-400 bg-slate-50/70 text-slate-900"
              : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <HiOutlineArrowsUpDown className="size-3.5 text-slate-400 shrink-0" />
            <span>{selectedOption.label}</span>
          </span>
          <HiOutlineChevronDown
            className={`size-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
              isOpen ? "rotate-180 text-slate-600" : ""
            }`}
          />
        </button>

        {isOpen && (
          <div
            role="listbox"
            aria-labelledby={id}
            className="absolute right-0 z-40 mt-1.5 w-full min-w-[160px] origin-top-right rounded-lg border border-slate-200 bg-white p-1 shadow-md shadow-slate-900/8"
          >
            {SORT_OPTIONS.map((option) => {
              const isSelected = option.value === selectedValue;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(option.value)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-slate-100 font-medium text-slate-900"
                      : "font-normal text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <span>{option.label}</span>
                  {isSelected && (
                    <HiCheck className="size-3.5 text-blue-600 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default SortOrderSelect;
