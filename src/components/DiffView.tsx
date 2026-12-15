import { useMemo } from "react";
import {
  buildWordDiffRows,
  type CompactDiffItem,
  type WordDiffRow,
} from "../../worker/lib/diff";

interface DiffViewProps {
  items: CompactDiffItem[];
  size?: "xs" | "sm";
  emptyMessage?: string;
}

const renderRow = (row: WordDiffRow, idx: number) => {
  if (row.type === "skip") {
    return (
      <div
        key={idx}
        className="px-2 py-0.5 text-[11px] text-neutral-400 dark:text-neutral-500 select-none"
      >
        ··· {row.count} unchanged {row.count === 1 ? "line" : "lines"} ···
      </div>
    );
  }

  if (row.type === "modify") {
    return (
      <div
        key={idx}
        className="px-2 rounded whitespace-pre-wrap break-words bg-neutral-100/70 dark:bg-neutral-900/70 text-neutral-800 dark:text-neutral-200"
      >
        <span
          aria-hidden="true"
          className="select-none text-neutral-400 dark:text-neutral-500"
        >
          {"~ "}
        </span>
        {row.segments.map((seg, sIdx) =>
          seg.type === "add" ? (
            <ins
              key={sIdx}
              className="no-underline bg-emerald-500/25 text-emerald-900 dark:bg-emerald-500/25 dark:text-emerald-200 rounded px-0.5"
            >
              {seg.text}
            </ins>
          ) : seg.type === "remove" ? (
            <del
              key={sIdx}
              className="bg-red-500/20 text-red-800 dark:bg-red-500/25 dark:text-red-200 line-through rounded px-0.5"
            >
              {seg.text}
            </del>
          ) : (
            <span key={sIdx}>{seg.text}</span>
          ),
        )}
      </div>
    );
  }

  if (row.type === "add") {
    return (
      <div
        key={idx}
        className="px-2 rounded whitespace-pre-wrap break-words bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
      >
        {`+ ${row.text}`}
      </div>
    );
  }

  if (row.type === "remove") {
    return (
      <div
        key={idx}
        className="px-2 rounded whitespace-pre-wrap break-words bg-red-500/15 text-red-700 dark:text-red-300 line-through"
      >
        {`- ${row.text}`}
      </div>
    );
  }

  return (
    <div
      key={idx}
      className="px-2 rounded whitespace-pre-wrap break-words text-neutral-500 dark:text-neutral-400"
    >
      {`  ${row.text}`}
    </div>
  );
};

export const DiffView = ({
  items,
  size = "sm",
  emptyMessage = "No textual changes.",
}: DiffViewProps) => {
  const rows = useMemo(() => buildWordDiffRows(items), [items]);
  const textClass =
    size === "xs" ? "text-xs leading-6" : "text-sm leading-7";

  if (rows.length === 0) {
    return (
      <div className={`px-2 py-1 font-mono text-neutral-400 ${textClass}`}>
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className={`font-mono space-y-0.5 ${textClass}`}>
      {rows.map((row, idx) => renderRow(row, idx))}
    </div>
  );
};
