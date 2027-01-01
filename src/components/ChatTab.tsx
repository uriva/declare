import { useEffect, useMemo, useRef, useState } from "react";
import {
  FileAudio,
  Film,
  Loader2,
  MessageSquare,
  Send,
  X,
} from "lucide-react";
import type {
  AgentMember,
  AgentRun,
  ChatMessage,
  HighlightFeedItem,
  Issue,
  ProjectMedia,
  ProjectStatus,
} from "../types";
import { detectTextDirection } from "../lib/bidi";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  formatHighlightChatMessage,
  parseQuotedChatMessage,
} from "../lib/highlightsFeed";
import { extractMediaFilesFromDataTransfer } from "../lib/media";
import { useMediaUpload } from "../lib/useMediaUpload";
import { Markdown } from "./Markdown";
import { MediaGalleryProvider } from "./MediaBlock";
import { MediaAttachButton } from "./MediaAttachButton";
import { VoiceInputButton } from "./VoiceInputButton";

interface ChatTabProps {
  projectId: string;
  projectSlug: string;
  projectName: string;
  projectStatus: ProjectStatus;
  messages: ChatMessage[];
  issues: Issue[];
  runs: AgentRun[];
  agentMembers?: AgentMember[];
  selectedAgentHandle?: string;
  onSelectAgentHandle?: (handle: string) => void;
  isMac?: boolean;
  quotedHighlight?: HighlightFeedItem | null;
  onClearQuotedHighlight?: () => void;
  onSendMessage: (body: string) => Promise<void>;
  onMarkRead: () => void;
  onOpenIssueNumber: (issueNumber: number) => void;
}

export const ChatTab = ({
  projectId,
  projectSlug,
  projectName,
  projectStatus,
  messages,
  issues,
  runs,
  agentMembers = [],
  selectedAgentHandle,
  onSelectAgentHandle,
  isMac = false,
  quotedHighlight = null,
  onClearQuotedHighlight,
  onSendMessage,
  onMarkRead,
  onOpenIssueNumber,
}: ChatTabProps) => {
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ProjectMedia[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevCountRef = useRef(0);

  const isInactive = projectStatus !== "active";

  const {
    isUploading,
    uploadError,
    isDraggingOver,
    setIsDraggingOver,
    uploadFiles,
  } = useMediaUpload({
    projectId,
    onUploaded: (media) => {
      setAttachments((prev) => [...prev, media]);
    },
  });

  useEffect(() => {
    setInput("");
    setAttachments([]);
    setError(null);
    prevCountRef.current = 0;
  }, [projectId]);

  // Mark private chat read on open and whenever new Claire replies arrive while viewing
  const latestAgentMessageAt = useMemo(() => {
    let max = 0;
    for (const m of messages) {
      if (m.authorType === "agent" && m.createdAt > max) {
        max = m.createdAt;
      }
    }
    return max;
  }, [messages]);

  useEffect(() => {
    onMarkRead();
  }, [projectId, latestAgentMessageAt, onMarkRead]);

  // Scroll to bottom when opening chat or receiving new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (messages.length !== prevCountRef.current) {
      prevCountRef.current = messages.length;
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // Focus composer when arriving from a highlight reference
  useEffect(() => {
    if (quotedHighlight && quotedHighlight.projectId === projectId) {
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    }
  }, [quotedHighlight?.id, projectId]);

  const activeQuotedHighlight =
    quotedHighlight && quotedHighlight.projectId === projectId
      ? quotedHighlight
      : null;

  const activeHandle = (
    selectedAgentHandle ||
    agentMembers[0]?.handle ||
    "claire"
  )
    .trim()
    .toLowerCase();
  const activeAgentMember = useMemo(
    () =>
      agentMembers.find((a) => a.handle.toLowerCase() === activeHandle) ?? null,
    [agentMembers, activeHandle],
  );
  const activeAgentLabel =
    activeAgentMember?.displayName ||
    (activeHandle === "claire" ? "Claire" : `@${activeHandle}`);
  const showAgentSwitcher = agentMembers.length > 1 && Boolean(onSelectAgentHandle);

  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const awaitingReply =
    !isInactive && lastMessage?.authorType === "human";
  const activeChatRun = useMemo(
    () =>
      runs.find(
        (r) =>
          r.status === "running" &&
          (r.agentName.toLowerCase() === activeHandle ||
            (activeHandle === "claire" && r.role === "claire") ||
            r.currentStep.toLowerCase().includes("chat")),
      ) ?? null,
    [runs, activeHandle],
  );

  const trimmed = input.trim();
  const canSend =
    !isInactive &&
    !sending &&
    !isUploading &&
    (trimmed.length > 0 || attachments.length > 0);

  const handleSend = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const mediaMarkdown = attachments.map((m) => m.markdown).join("\n");
    const rawBody =
      trimmed && mediaMarkdown
        ? `${trimmed}\n\n${mediaMarkdown}`
        : trimmed || mediaMarkdown;
    const fullBody = activeQuotedHighlight
      ? formatHighlightChatMessage(activeQuotedHighlight, rawBody)
      : rawBody;
    try {
      setInput("");
      setAttachments([]);
      if (activeQuotedHighlight) {
        onClearQuotedHighlight?.();
      }
      await onSendMessage(fullBody);
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
      });
    } catch (err) {
      setInput(trimmed);
      setError(
        err instanceof Error ? err.message : "Could not send chat message.",
      );
    } finally {
      setSending(false);
    }
  };

  const modEnterLabel = isMac ? "⌘↵" : "Ctrl+↵";

  return (
    <div
      className="flex flex-col h-full bg-white dark:bg-[#0a0a0a]"
      onDragOver={(e) => {
        if (!isInactive && e.dataTransfer?.types?.includes("Files")) {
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
        if (isInactive) return;
        const files = extractMediaFilesFromDataTransfer(e.dataTransfer);
        setIsDraggingOver(false);
        if (files.length > 0) {
          e.preventDefault();
          void uploadFiles(files);
        }
      }}
    >
      {/* Per-agent chat switcher (only shown when project has multiple agents) */}
      {showAgentSwitcher && (
        <div
          data-chat-agent-switcher
          className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0"
        >
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-2 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {agentMembers.map((member) => {
                const isSelected = member.handle.toLowerCase() === activeHandle;
                return (
                  <button
                    key={member.handle}
                    type="button"
                    onClick={() => onSelectAgentHandle?.(member.handle)}
                    title={member.bio ?? member.displayName}
                    className={`px-2.5 py-1 text-xs font-mono rounded-full transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "bg-neutral-100 text-neutral-600 hover:text-black dark:bg-[#161616] dark:text-neutral-300 dark:hover:text-white"
                    }`}
                  >
                    @{member.handle}
                  </button>
                );
              })}
            </div>
            {activeAgentMember?.bio && (
              <span className="text-xs text-neutral-400 dark:text-neutral-500 truncate max-w-xs">
                {activeAgentMember.bio}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Message stream */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain"
      >
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
          {messages.length === 0 ? (
            <div className="py-14 sm:py-20 text-center space-y-3 max-w-md mx-auto">
              <div className="mx-auto w-10 h-10 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#111111] flex items-center justify-center text-neutral-500 dark:text-neutral-400">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-medium text-neutral-950 dark:text-white">
                  {showAgentSwitcher
                    ? `Private chat with @${activeHandle}`
                    : `Your private chat on ${projectName}`}
                </h2>
                <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  {activeAgentMember?.bio ? (
                    <>
                      {activeAgentMember.bio}. Messages here are private to your
                      account — not shared with other project members.
                    </>
                  ) : (
                    <>
                      Ask {activeAgentLabel} questions, explore metrics, or brainstorm
                      without cluttering shared Issues. Messages here are private to
                      your account — not shared with other project members.
                    </>
                  )}
                </p>
              </div>
            </div>
          ) : (
            <MediaGalleryProvider>
              <div className="space-y-4">
                {messages.map((msg) => {
                  const isHuman = msg.authorType === "human";
                  if (isHuman) {
                    const parsed = parseQuotedChatMessage(msg.body);
                    const textDir = detectTextDirection(parsed.text);
                    return (
                      <div key={msg.id} className="flex flex-col items-end gap-1">
                        <div className="max-w-[88%] sm:max-w-[80%] rounded-2xl rounded-br-md bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950 px-4 py-2.5 text-sm leading-relaxed break-words space-y-2">
                          {parsed.quote && (
                            <div
                              dir="auto"
                              className="border-l-2 border-white/40 dark:border-neutral-950/35 pl-2.5 text-xs leading-relaxed opacity-80 whitespace-pre-wrap"
                            >
                              {parsed.quote}
                            </div>
                          )}
                          <div dir={textDir} className="whitespace-pre-wrap">
                            {parsed.text}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 px-1 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                          <span title={formatFullTimestamp(msg.createdAt)}>
                            {formatTimestamp(msg.createdAt)}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className="flex flex-col items-start gap-1">
                      <div className="max-w-[94%] sm:max-w-[88%] rounded-2xl rounded-bl-md border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111] px-4 py-3">
                        <Markdown
                          content={msg.body}
                          projectId={projectId}
                          projectSlug={projectSlug}
                          issues={issues}
                          onOpenIssueNumber={onOpenIssueNumber}
                        />
                      </div>
                      <div className="flex items-center gap-2 px-1 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                        <span>{msg.authorName || activeHandle}</span>
                        {msg.model && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-[180px]">
                              {msg.model}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span title={formatFullTimestamp(msg.createdAt)}>
                          {formatTimestamp(msg.createdAt)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </MediaGalleryProvider>
          )}

          {awaitingReply && (
            <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400 pt-1">
              <Loader2
                aria-hidden="true"
                className="w-3.5 h-3.5 animate-spin text-emerald-500 shrink-0"
              />
              <span>
                {activeChatRun
                  ? `${activeAgentLabel} · ${activeChatRun.currentStep}`
                  : `Waiting for ${activeAgentLabel} to reply…`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white dark:bg-[#0a0a0a]">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-3 space-y-2">
          {activeQuotedHighlight && (
            <div
              data-quoted-highlight={activeQuotedHighlight.id}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#111111] px-3 py-2 flex items-start justify-between gap-2.5"
            >
              <div className="min-w-0 flex-1 border-l-2 border-neutral-400 dark:border-neutral-600 pl-2.5 space-y-0.5">
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  <span>{activeQuotedHighlight.badge}</span>
                  {activeQuotedHighlight.issueNumber != null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>#{activeQuotedHighlight.issueNumber}</span>
                    </>
                  )}
                </div>
                <p
                  dir="auto"
                  className="text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed line-clamp-2"
                >
                  {activeQuotedHighlight.tldr}
                </p>
              </div>
              {onClearQuotedHighlight && (
                <button
                  type="button"
                  onClick={onClearQuotedHighlight}
                  aria-label="Remove referenced highlight"
                  title="Remove referenced highlight"
                  className="p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
          {(attachments.length > 0 || uploadError || error) && (
            <div className="space-y-1.5">
              {attachments.length > 0 && (
                <div className="flex items-center flex-wrap gap-2">
                  {attachments.map((m) => (
                    <div
                      key={m.id}
                      className="relative inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#161616] overflow-hidden pr-1"
                    >
                      {m.mediaKind === "image" ? (
                        <img
                          src={m.url}
                          alt={m.alt || m.filename}
                          className="w-10 h-10 object-cover"
                        />
                      ) : (
                        <div className="px-2 py-1.5 inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 max-w-[170px]">
                          {m.mediaKind === "video" ? (
                            <Film className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                          ) : (
                            <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                          )}
                          <span className="truncate">{m.filename}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) =>
                            prev.filter((item) => item.id !== m.id),
                          )
                        }
                        aria-label="Remove attachment"
                        className="p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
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
              {error && (
                <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
              )}
            </div>
          )}

          <div
            className={`rounded-2xl border bg-neutral-50/60 dark:bg-[#111111] px-3.5 py-2.5 flex items-end gap-2 transition-colors ${
              isDraggingOver
                ? "border-black dark:border-white"
                : "border-neutral-200 dark:border-neutral-800 focus-within:border-neutral-400 dark:focus-within:border-neutral-600"
            }`}
          >
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                if (isInactive) return;
                const files = extractMediaFilesFromDataTransfer(e.clipboardData);
                if (files.length > 0) {
                  e.preventDefault();
                  void uploadFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              disabled={isInactive || sending}
              rows={1}
              placeholder={
                isInactive
                  ? `Project is ${projectStatus} — resume it to chat with ${activeAgentLabel}.`
                  : activeQuotedHighlight
                    ? "Say something about this highlight…"
                    : `Message ${activeAgentLabel} privately…`
              }
              aria-label={`Message ${activeAgentLabel} privately`}
              className="flex-1 min-h-[26px] max-h-[180px] resize-none bg-transparent text-sm leading-6 text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none disabled:opacity-50"
            />
            <div className="flex items-center gap-1 shrink-0">
              {!isInactive && (
                <MediaAttachButton
                  onFilesSelected={(files) => void uploadFiles(files)}
                  disabled={sending}
                  uploading={isUploading}
                />
              )}
              <VoiceInputButton
                value={input}
                onChange={setInput}
                inputRef={textareaRef}
                disabled={isInactive || sending}
                ariaLabel="Dictate chat message"
              />
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!canSend}
                title={`Send (${modEnterLabel} or Enter)`}
                aria-label="Send message"
                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-30 transition-opacity cursor-pointer disabled:cursor-default"
              >
                {sending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
