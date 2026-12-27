import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import {
  ArrowUp,
  Check,
  FileAudio,
  Film,
  MessageSquare,
  RotateCcw,
  X,
} from "lucide-react";
import type { Issue } from "../types";
import { shouldShowIssueReplyComposer } from "../lib/issues";
import {
  extractDeclareMediaRefsFromMarkdown,
  extractMediaFilesFromDataTransfer,
  insertMarkdownAtCursor,
  replaceFirstExact,
} from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { MediaAttachButton } from "./MediaAttachButton";
import { VoiceInputButton } from "./VoiceInputButton";

export interface IssueReplyComposerHandle {
  focus: () => void;
  clearDraft: () => void;
}

const AssignBackCheckbox = memo(
  ({
    checked,
    onChange,
  }: {
    checked: boolean;
    onChange: (checked: boolean) => void;
  }) => (
    <label className="relative inline-flex items-center gap-2 min-h-[36px] sm:min-h-0 py-1 sm:py-0 text-xs text-neutral-500 dark:text-neutral-300 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 rounded-[4px] border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-neutral-900/30 dark:peer-focus-visible:ring-white/30 ${
          checked
            ? "bg-neutral-900 border-neutral-900 text-white dark:bg-white dark:border-white dark:text-[#0a0a0a]"
            : "bg-transparent border-neutral-300 dark:border-neutral-700"
        }`}
      >
        {checked && <Check className="w-3 h-3 sm:w-2.5 sm:h-2.5" strokeWidth={3} />}
      </span>
      Assign back to agent
    </label>
  ),
);
AssignBackCheckbox.displayName = "AssignBackCheckbox";

interface IssueReplyComposerProps {
  projectId: string;
  issueId: string;
  issueStatus: Issue["status"];
  variant: "desktop" | "mobile";
  busy: boolean;
  canAcknowledge: boolean;
  draftRef: MutableRefObject<string>;
  reassignToClaireRef: MutableRefObject<boolean>;
  onUploadingChange?: (uploading: boolean) => void;
  onSendReply: (
    issueId: string,
    body: string,
    reassignToClaire: boolean,
  ) => Promise<boolean>;
  onAcknowledge?: (issueId: string) => void;
  onCloseIssue?: (issueId: string, draftBody?: string) => Promise<void>;
  onReopenIssue?: (issueId: string) => Promise<void>;
}

const IssueReplyComposerInner = forwardRef<
  IssueReplyComposerHandle,
  IssueReplyComposerProps
>(
  (
    {
      projectId,
      issueId,
      issueStatus,
      variant,
      busy,
      canAcknowledge,
      draftRef,
      reassignToClaireRef,
      onUploadingChange,
      onSendReply,
      onAcknowledge,
      onCloseIssue,
      onReopenIssue,
    },
    ref,
  ) => {
    const [replyText, setReplyTextState] = useState(() => draftRef.current);
    const [isReplyComposerOpen, setIsReplyComposerOpen] = useState(false);
    const [reassignToClaire, setReassignToClaireState] = useState(
      () => reassignToClaireRef.current,
    );
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const issueIdRef = useRef(issueId);
    issueIdRef.current = issueId;
    const prevIssueIdRef = useRef(issueId);
    const placeholderSeqRef = useRef(0);
    const placeholderByFileRef = useRef<WeakMap<File, string>>(new WeakMap());

    const setReplyText = useCallback(
      (updater: string | ((current: string) => string)) => {
        setReplyTextState((curr) => {
          const next = typeof updater === "function" ? updater(curr) : updater;
          draftRef.current = next;
          return next;
        });
      },
      [draftRef],
    );

    const setReassignToClaire = useCallback(
      (checked: boolean) => {
        reassignToClaireRef.current = checked;
        setReassignToClaireState(checked);
      },
      [reassignToClaireRef],
    );

    const {
      isUploading,
      uploadError,
      clearUploadError,
      isDraggingOver,
      setIsDraggingOver,
      uploadFiles,
    } = useMediaUpload({
      projectId,
      onBeforeUpload: (file) => {
        const seq = ++placeholderSeqRef.current;
        const safeName = (file.name || "media").replace(/[\[\]()\r\n]/g, "");
        const placeholder = `![Uploading ${safeName}...](#uploading-${seq})`;
        placeholderByFileRef.current.set(file, placeholder);
        const el = textareaRef.current;
        const selStart =
          el && document.activeElement === el ? el.selectionStart : undefined;
        const selEnd =
          el && document.activeElement === el ? el.selectionEnd : undefined;
        setReplyText((curr) => {
          const inserted = insertMarkdownAtCursor(
            curr,
            placeholder,
            selStart,
            selEnd,
          );
          return inserted.value;
        });
      },
      onUploaded: (media, file) => {
        const placeholder = placeholderByFileRef.current.get(file);
        if (placeholder) {
          setReplyText((curr) =>
            curr.includes(placeholder)
              ? replaceFirstExact(curr, placeholder, media.markdown)
              : insertMarkdownAtCursor(curr, media.markdown).value,
          );
        } else {
          setReplyText(
            (curr) => insertMarkdownAtCursor(curr, media.markdown).value,
          );
        }
      },
      onFailed: (file) => {
        const placeholder = placeholderByFileRef.current.get(file);
        if (placeholder) {
          setReplyText((curr) => replaceFirstExact(curr, placeholder, ""));
        }
      },
    });

    useEffect(() => {
      onUploadingChange?.(isUploading);
    }, [isUploading, onUploadingChange]);

    // Reset draft and composer state when navigating between issues
    useEffect(() => {
      if (prevIssueIdRef.current !== issueId) {
        prevIssueIdRef.current = issueId;
        draftRef.current = "";
        setReplyTextState("");
        setIsReplyComposerOpen(false);
        clearUploadError();
        setIsDraggingOver(false);
      }
    }, [issueId, draftRef, clearUploadError, setIsDraggingOver]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
          });
        },
        clearDraft: () => {
          draftRef.current = "";
          setReplyTextState("");
        },
      }),
      [draftRef],
    );

    const replyMediaRefs = useMemo(
      () => extractDeclareMediaRefsFromMarkdown(replyText),
      [replyText],
    );

    const showReplyComposer = shouldShowIssueReplyComposer({
      canAcknowledge,
      isComposerOpen: isReplyComposerOpen,
      hasDraftOrUpload: replyText.length > 0 || isUploading,
    });

    const handleSubmit = async () => {
      const trimmed = replyText.trim();
      if (!trimmed || busy || isUploading) return;
      const rawDraft = replyText;
      const targetIssueId = issueId;
      setReplyText("");
      const succeeded = await onSendReply(
        targetIssueId,
        trimmed,
        reassignToClaire,
      );
      if (!succeeded && issueIdRef.current === targetIssueId) {
        setReplyText((curr) => (curr === "" ? rawDraft : curr));
      }
    };

    const handleClose = async () => {
      if (!onCloseIssue || busy || isUploading) return;
      const trimmed = replyText.trim();
      await onCloseIssue(issueId, trimmed || undefined);
    };

    if (variant === "mobile") {
      if (issueStatus !== "open") {
        if (!onReopenIssue) return null;
        return (
          <div className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3">
            <span className="text-xs text-neutral-500 dark:text-neutral-300">
              This issue is closed.
            </span>
            <button
              type="button"
              onClick={() => void onReopenIssue(issueId)}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-5 text-sm font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 active:scale-[0.97] active:bg-neutral-100 dark:active:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {busy ? "Reopening…" : "Reopen issue"}
            </button>
          </div>
        );
      }

      if (!showReplyComposer) {
        return (
          <div className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsReplyComposerOpen(true);
                requestAnimationFrame(() => {
                  textareaRef.current?.focus();
                });
              }}
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 text-sm font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 active:scale-[0.97] active:bg-neutral-100 dark:active:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
            >
              <MessageSquare className="w-4 h-4" />
              Comment
            </button>
            {onAcknowledge && (
              <button
                type="button"
                onClick={() => onAcknowledge(issueId)}
                disabled={busy}
                title="Acknowledge and remove from your queue without waking the agent"
                className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] active:scale-[0.98] disabled:opacity-30 transition-opacity cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Acknowledge
              </button>
            )}
          </div>
        );
      }

      return (
        <div
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes("Files")) {
              e.preventDefault();
              setIsDraggingOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDraggingOver(false);
            }
          }}
          onDrop={(e) => {
            const files = extractMediaFilesFromDataTransfer(e.dataTransfer);
            setIsDraggingOver(false);
            if (files.length > 0) {
              e.preventDefault();
              void uploadFiles(files);
            }
          }}
          className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] space-y-1.5"
        >
          {replyMediaRefs.length > 0 && (
            <div className="flex items-center flex-wrap gap-2">
              {replyMediaRefs.map((refItem, idx) => (
                <div
                  key={`${refItem.mediaId}-${idx}`}
                  className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#141414] overflow-hidden pr-1"
                >
                  {refItem.kind === "image" ? (
                    <img
                      src={refItem.url}
                      alt={refItem.alt}
                      className="w-10 h-10 object-cover"
                    />
                  ) : (
                    <div className="px-2 py-1.5 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[160px]">
                      {refItem.kind === "video" ? (
                        <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                      ) : (
                        <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                      )}
                      <span className="truncate">
                        {refItem.alt || refItem.kind}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setReplyText((curr) =>
                        replaceFirstExact(curr, refItem.fullMatch, ""),
                      )
                    }
                    title="Remove attachment"
                    aria-label="Remove attachment"
                    className={`${
                      refItem.kind === "image"
                        ? "absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/65 text-white opacity-90 hover:opacity-100"
                        : "p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white"
                    } cursor-pointer transition-opacity`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {uploadError && (
            <p className="text-xs text-red-600 dark:text-red-400 px-1">
              {uploadError}
            </p>
          )}
          <div
            className={`flex items-end gap-1 rounded-[22px] border pl-3.5 pr-1.5 py-1.5 transition-colors ${
              isDraggingOver
                ? "border-black dark:border-white bg-neutral-50/70 dark:bg-[#141414]"
                : "border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#121212] focus-within:border-neutral-400 dark:focus-within:border-neutral-600"
            }`}
          >
            <div className="flex-1 min-w-0 grid">
              <div
                aria-hidden="true"
                className="col-start-1 row-start-1 invisible whitespace-pre-wrap break-words text-base leading-snug py-2 max-h-32 overflow-hidden pointer-events-none"
              >
                {replyText ? `${replyText}\u200b` : "\u200b"}
              </div>
              <textarea
                ref={textareaRef}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onPaste={(e) => {
                  const files = extractMediaFilesFromDataTransfer(
                    e.clipboardData,
                  );
                  if (files.length > 0) {
                    e.preventDefault();
                    void uploadFiles(files);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                rows={1}
                placeholder="Reply to agent…"
                className="col-start-1 row-start-1 w-full min-w-0 max-h-32 resize-none bg-transparent text-base leading-snug py-2 overflow-y-auto focus:outline-none text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400"
              />
            </div>
            <div className="flex items-center shrink-0">
              <MediaAttachButton
                onFilesSelected={uploadFiles}
                disabled={busy}
                uploading={isUploading}
                size="md"
              />
              <VoiceInputButton
                key={issueId}
                value={replyText}
                onChange={setReplyText}
                inputRef={textareaRef}
                disabled={busy}
                size="md"
                ariaLabel="Dictate reply"
              />
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!replyText.trim() || busy || isUploading}
                aria-label={isUploading ? "Uploading…" : "Send reply"}
                title={isUploading ? "Uploading…" : "Send reply"}
                className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-25 active:scale-95 transition-opacity cursor-pointer shrink-0 ml-0.5"
              >
                <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.25} />
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-1">
            <AssignBackCheckbox
              checked={reassignToClaire}
              onChange={setReassignToClaire}
            />
            {canAcknowledge && onAcknowledge && (
              <button
                type="button"
                onClick={() => onAcknowledge(issueId)}
                disabled={busy || isUploading}
                title="Acknowledge and remove from your queue without waking the agent"
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white active:scale-95 disabled:opacity-30 transition-colors cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                Acknowledge
              </button>
            )}
          </div>
        </div>
      );
    }

    // Desktop variant
    if (issueStatus !== "open") {
      if (!onReopenIssue) return null;
      return (
        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <span className="text-xs text-neutral-500 dark:text-neutral-300">
            This issue is closed.
          </span>
          <button
            type="button"
            onClick={() => void onReopenIssue(issueId)}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {busy ? "Reopening…" : "Reopen issue"}
          </button>
        </div>
      );
    }

    if (!showReplyComposer) {
      return (
        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setIsReplyComposerOpen(true);
              requestAnimationFrame(() => {
                textareaRef.current?.focus();
              });
            }}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Comment
          </button>

          <div className="flex items-center gap-2">
            {onCloseIssue && (
              <button
                type="button"
                onClick={() => void handleClose()}
                disabled={busy}
                title="Close issue without waking the agent"
                className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
              >
                Close issue
              </button>
            )}
            {onAcknowledge && (
              <button
                type="button"
                onClick={() => onAcknowledge(issueId)}
                disabled={busy}
                title="Acknowledge and remove from your queue without waking the agent"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Acknowledge
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            setIsDraggingOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDraggingOver(false);
          }
        }}
        onDrop={(e) => {
          const files = extractMediaFilesFromDataTransfer(e.dataTransfer);
          setIsDraggingOver(false);
          if (files.length > 0) {
            e.preventDefault();
            void uploadFiles(files);
          }
        }}
        className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3 [overflow-anchor:none]"
      >
        <div className="relative">
          <textarea
            ref={textareaRef}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onPaste={(e) => {
              const files = extractMediaFilesFromDataTransfer(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                void uploadFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={3}
            placeholder="Reply to agent, or paste/drop an image or video... (Ctrl+Enter to send)"
            className={`block w-full text-sm p-3.5 pr-20 bg-transparent border rounded-2xl text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 focus:outline-none transition-colors ${
              isDraggingOver
                ? "border-black dark:border-white bg-neutral-50/70 dark:bg-[#141414]"
                : "border-neutral-200 dark:border-neutral-800 focus:border-black dark:focus:border-white"
            }`}
          />
          <div className="absolute right-2.5 bottom-2.5 flex items-center gap-0.5">
            <MediaAttachButton
              onFilesSelected={uploadFiles}
              disabled={busy}
              uploading={isUploading}
            />
            <VoiceInputButton
              key={issueId}
              value={replyText}
              onChange={setReplyText}
              inputRef={textareaRef}
              disabled={busy}
              ariaLabel="Dictate reply"
            />
          </div>
        </div>
        {replyMediaRefs.length > 0 && (
          <div className="flex items-center flex-wrap gap-2">
            {replyMediaRefs.map((refItem, idx) => (
              <div
                key={`${refItem.mediaId}-${idx}`}
                className="group relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#141414] overflow-hidden pr-1"
              >
                {refItem.kind === "image" ? (
                  <img
                    src={refItem.url}
                    alt={refItem.alt}
                    className="w-12 h-12 object-cover"
                  />
                ) : (
                  <div className="px-2.5 py-2 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[180px]">
                    {refItem.kind === "video" ? (
                      <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                    ) : (
                      <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                    )}
                    <span className="truncate">
                      {refItem.alt || refItem.kind}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setReplyText((curr) =>
                      replaceFirstExact(curr, refItem.fullMatch, ""),
                    )
                  }
                  title="Remove attachment"
                  aria-label="Remove attachment"
                  className={`${
                    refItem.kind === "image"
                      ? "absolute top-1 right-1 p-0.5 rounded-full bg-black/65 text-white opacity-90 hover:opacity-100"
                      : "p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white"
                  } cursor-pointer transition-opacity`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        {uploadError && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {uploadError}
          </p>
        )}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <AssignBackCheckbox
            checked={reassignToClaire}
            onChange={setReassignToClaire}
          />

          <div className="flex items-center gap-2">
            {canAcknowledge && onAcknowledge && (
              <button
                type="button"
                onClick={() => onAcknowledge(issueId)}
                disabled={busy || isUploading}
                title="Acknowledge and remove from your queue without waking the agent"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-black hover:text-white hover:border-black dark:hover:bg-white dark:hover:text-[#0a0a0a] dark:hover:border-white disabled:opacity-30 transition-colors cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Acknowledge
              </button>
            )}
            {onCloseIssue && (
              <button
                type="button"
                onClick={() => void handleClose()}
                disabled={busy || isUploading}
                title="Close issue without waking the agent"
                className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors cursor-pointer"
              >
                Close issue
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!replyText.trim() || busy || isUploading}
              className="px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer"
            >
              {isUploading ? "Uploading…" : "Reply"}
            </button>
          </div>
        </div>
      </div>
    );
  },
);

IssueReplyComposerInner.displayName = "IssueReplyComposer";

export const IssueReplyComposer = memo(IssueReplyComposerInner);
