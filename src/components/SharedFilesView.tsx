import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Eye,
  FileText,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Unlink,
} from "lucide-react";
import type { ProjectSummary, SharedFile } from "../types";
import { formatTimestamp } from "../lib/format";
import { Markdown } from "./Markdown";

interface SharedFilesViewProps {
  sharedFiles: SharedFile[];
  loading?: boolean;
  projects: ProjectSummary[];
  initialSelectedId?: string | null;
  onCreate: (input: {
    title: string;
    content: string;
    projectIds: string[];
  }) => Promise<SharedFile>;
  onUpdate: (
    id: string,
    input: { title: string; content: string },
  ) => Promise<void>;
  onWake: (
    id: string,
    input?: { previousContent?: string; previousTitle?: string },
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onToggleProject: (
    sharedFileId: string,
    projectId: string,
    connect: boolean,
  ) => Promise<void>;
  onSetProjects: (sharedFileId: string, projectIds: string[]) => Promise<void>;
  onOpenProject: (projectId: string) => void;
}

export const SharedFilesView = ({
  sharedFiles,
  loading = false,
  projects,
  initialSelectedId = null,
  onCreate,
  onUpdate,
  onWake,
  onDelete,
  onToggleProject,
  onSetProjects,
  onOpenProject,
}: SharedFilesViewProps) => {
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId ?? sharedFiles[0]?.id ?? null,
  );
  const [creating, setCreating] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newProjectIds, setNewProjectIds] = useState<string[]>([]);
  const [submittingCreate, setSubmittingCreate] = useState(false);

  // Edit state for selected file
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [waking, setWaking] = useState(false);
  const [pendingWake, setPendingWake] = useState<{
    fileId: string;
    previousContent: string;
    previousTitle: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedId && sharedFiles.some((f) => f.id === initialSelectedId)) {
      setSelectedId(initialSelectedId);
      setCreating(false);
    }
  }, [initialSelectedId, sharedFiles]);

  useEffect(() => {
    if (creating) return;
    if (!selectedId || !sharedFiles.some((f) => f.id === selectedId)) {
      setSelectedId(sharedFiles[0]?.id ?? null);
    }
  }, [sharedFiles, selectedId, creating]);

  const selectedFile = useMemo(
    () => sharedFiles.find((f) => f.id === selectedId) ?? null,
    [sharedFiles, selectedId],
  );

  useEffect(() => {
    if (!selectedFile) return;
    setEditTitle(selectedFile.title);
    setEditContent(selectedFile.content);
    setConfirmDeleteId(null);
    setError(null);
  }, [selectedFile?.id, selectedFile?.version]);

  useEffect(() => {
    setPendingWake((curr) =>
      curr && curr.fileId === selectedFile?.id ? curr : null,
    );
  }, [selectedFile?.id]);

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      if (a.status !== b.status) {
        const rank = (s: ProjectSummary["status"]) =>
          s === "active" ? 0 : s === "paused" ? 1 : 2;
        return rank(a.status) - rank(b.status);
      }
      return a.name.localeCompare(b.name);
    });
  }, [projects]);

  const isDirty = Boolean(
    selectedFile &&
      (editTitle.trim() !== selectedFile.title ||
        editContent !== selectedFile.content),
  );

  const connectedProjectSet = useMemo(
    () => new Set(selectedFile?.projectIds ?? []),
    [selectedFile?.projectIds],
  );

  const connectedActiveCount = useMemo(() => {
    if (!selectedFile) return 0;
    return projects.filter(
      (p) => connectedProjectSet.has(p.id) && p.status === "active",
    ).length;
  }, [projects, selectedFile, connectedProjectSet]);

  const startCreate = () => {
    setCreating(true);
    setNewTitle("");
    setNewContent("");
    setNewProjectIds([]);
    setError(null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || submittingCreate) return;
    setSubmittingCreate(true);
    setError(null);
    try {
      const created = await onCreate({
        title,
        content: newContent,
        projectIds: newProjectIds,
      });
      setCreating(false);
      setSelectedId(created.id);
      setPreviewMode(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleSave = async () => {
    if (!selectedFile || !isDirty || saving) return;
    const title = editTitle.trim();
    if (!title) {
      setError("Title is required");
      return;
    }
    const fileId = selectedFile.id;
    const previousContent = selectedFile.content;
    const previousTitle = selectedFile.title;
    const shouldAskWake = connectedActiveCount > 0;
    setSaving(true);
    setError(null);
    try {
      await onUpdate(fileId, { title, content: editContent });
      if (shouldAskWake) {
        setPendingWake((curr) =>
          curr && curr.fileId === fileId
            ? curr
            : { fileId, previousContent, previousTitle },
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmWake = async () => {
    if (!selectedFile || !pendingWake || waking) return;
    setWaking(true);
    setError(null);
    try {
      await onWake(selectedFile.id, {
        previousContent: pendingWake.previousContent,
        previousTitle: pendingWake.previousTitle,
      });
      setPendingWake(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWaking(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedFile || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const idToDelete = selectedFile.id;
      await onDelete(idToDelete);
      setConfirmDeleteId(null);
      const next = sharedFiles.find((f) => f.id !== idToDelete);
      setSelectedId(next?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleToggle = async (projectId: string, currentlyConnected: boolean) => {
    if (!selectedFile || busyProjectId || bulkBusy) return;
    setBusyProjectId(projectId);
    setError(null);
    try {
      await onToggleProject(selectedFile.id, projectId, !currentlyConnected);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleBulkConnect = async (connectAll: boolean) => {
    if (!selectedFile || bulkBusy || busyProjectId) return;
    setBulkBusy(true);
    setError(null);
    try {
      const nextIds = connectAll
        ? sortedProjects
            .filter((p) => p.status !== "killed")
            .map((p) => p.id)
        : [];
      await onSetProjects(selectedFile.id, nextIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBulkBusy(false);
    }
  };

  if (loading && sharedFiles.length === 0) {
    return (
      <main className="flex-1 flex items-center justify-center p-8">
        <Loader2 className="w-4 h-4 animate-spin text-neutral-400" />
      </main>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {sharedFiles.length === 0 && !creating ? (
          <div className="py-12 max-w-md space-y-3">
            <h2 className="text-lg font-medium tracking-tight text-neutral-900 dark:text-neutral-100">
              Share practices across projects
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Create reusable Markdown files — like marketing habits, SEO
              routines, or engineering rules — and connect or disconnect them to
              any project. Edits save quietly and let you choose whether to wake
              connected projects.
            </p>
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New shared file</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)] gap-6 items-start">
            {/* Sidebar list */}
            <aside className="space-y-2">
              <div className="flex items-center justify-between gap-2 pb-1">
                <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                  Shared files
                </span>
                <button
                  type="button"
                  onClick={startCreate}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:border-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>New</span>
                </button>
              </div>

              <div className="space-y-1">
                {sharedFiles.map((f) => {
                  const active = !creating && selectedFile?.id === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setCreating(false);
                        setSelectedId(f.id);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                        active
                          ? "bg-neutral-100 dark:bg-neutral-900 text-neutral-950 dark:text-white"
                          : "text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900/50 hover:text-neutral-900 dark:hover:text-neutral-100"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-60" />
                        <span className="text-sm font-medium truncate">
                          {f.title}
                        </span>
                      </div>
                      <div className="mt-0.5 pl-5.5 flex items-center gap-2 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                        <span>v{f.version}</span>
                        <span>·</span>
                        <span>
                          {f.projectIds.length}{" "}
                          {f.projectIds.length === 1 ? "project" : "projects"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Detail / Editor */}
            <section className="min-w-0">
              {creating ? (
                <form onSubmit={handleCreateSubmit} className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                      New shared file
                    </h2>
                    {sharedFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCreating(false)}
                        className="text-xs text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Title (e.g. Marketing & SEO)"
                    autoFocus
                    className="w-full px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600"
                  />

                  <textarea
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    rows={10}
                    placeholder="Write shared practices, rules, or habits in Markdown…&#10;&#10;e.g. Use Google Search Console regularly to optimize marketing."
                    className="w-full px-3 py-2.5 text-sm font-mono leading-relaxed rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600 resize-y"
                  />

                  {sortedProjects.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                          Connect to projects
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setNewProjectIds(
                              newProjectIds.length ===
                                sortedProjects.filter((p) => p.status !== "killed")
                                  .length
                                ? []
                                : sortedProjects
                                    .filter((p) => p.status !== "killed")
                                    .map((p) => p.id),
                            )
                          }
                          className="text-xs text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          {newProjectIds.length > 0 ? "Clear" : "Select all"}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {sortedProjects.map((p) => {
                          const selected = newProjectIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                setNewProjectIds((curr) =>
                                  curr.includes(p.id)
                                    ? curr.filter((id) => id !== p.id)
                                    : [...curr, p.id],
                                )
                              }
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                                selected
                                  ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
                                  : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600"
                              }`}
                            >
                              {selected && <Check className="w-3 h-3 shrink-0" />}
                              <span>{p.name}</span>
                              {p.status === "paused" && (
                                <span className="opacity-60 font-mono text-[10px]">
                                  paused
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={!newTitle.trim() || submittingCreate}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
                    >
                      {submittingCreate && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>
                        {newProjectIds.length > 0
                          ? `Create & connect (${newProjectIds.length})`
                          : "Create shared file"}
                      </span>
                    </button>
                  </div>
                </form>
              ) : selectedFile ? (
                <div className="space-y-6">
                  {/* Title + Actions */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Shared file title"
                        className="flex-1 min-w-[200px] text-lg font-medium tracking-tight bg-transparent text-neutral-950 dark:text-neutral-50 border-b border-transparent hover:border-neutral-200 dark:hover:border-neutral-800 focus:border-neutral-400 dark:focus:border-neutral-600 focus:outline-none py-0.5"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewMode((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                        >
                          {previewMode ? (
                            <>
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>Preview</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={!isDirty || saving}
                          onClick={() => void handleSave()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-30"
                        >
                          {saving && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>{saving ? "Saving…" : "Save"}</span>
                        </button>

                        {confirmDeleteId === selectedFile.id ? (
                          <div className="inline-flex items-center gap-1 pl-1">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={() => void handleDelete()}
                              className="px-2.5 py-1 rounded-full text-xs font-medium bg-red-600 text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
                            >
                              {deleting ? "Deleting…" : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(selectedFile.id)}
                            title="Delete shared file"
                            aria-label="Delete shared file"
                            className="p-1.5 rounded-full text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:text-red-400 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                      <span>v{selectedFile.version}</span>
                      <span>·</span>
                      <span>
                        updated {formatTimestamp(selectedFile.updatedAt)}
                      </span>
                      {isDirty && (
                        <>
                          <span>·</span>
                          <span className="text-amber-600 dark:text-amber-400">
                            unsaved changes
                          </span>
                        </>
                      )}
                    </div>

                    {pendingWake &&
                      pendingWake.fileId === selectedFile.id &&
                      connectedActiveCount > 0 && (
                        <div className="flex items-center justify-between gap-3 flex-wrap px-3.5 py-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60">
                          <span className="text-xs text-neutral-700 dark:text-neutral-200">
                            Saved v{selectedFile.version}. Wake{" "}
                            {connectedActiveCount} connected{" "}
                            {connectedActiveCount === 1
                              ? "project"
                              : "projects"}
                            ?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={waking}
                              onClick={() => void handleConfirmWake()}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
                            >
                              {waking && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              <span>
                                {waking
                                  ? "Waking…"
                                  : `Wake ${connectedActiveCount}`}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={waking}
                              onClick={() => setPendingWake(null)}
                              className="px-2.5 py-1 rounded-full text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                            >
                              No
                            </button>
                          </div>
                        </div>
                      )}

                    {previewMode ? (
                      <div className="min-h-[200px] p-4 rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/40 dark:bg-neutral-900/30">
                        {editContent.trim() ? (
                          <Markdown content={editContent} />
                        ) : (
                          <p className="text-xs text-neutral-400 italic">
                            Empty file
                          </p>
                        )}
                      </div>
                    ) : (
                      <textarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                            e.preventDefault();
                            void handleSave();
                          }
                        }}
                        rows={11}
                        placeholder="Write shared practices or instructions in Markdown…"
                        className="w-full px-3.5 py-2.5 text-sm font-mono leading-relaxed rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600 resize-y"
                      />
                    )}
                  </div>

                  {/* Connected projects */}
                  <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h3 className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                          Connected projects
                        </h3>
                        <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5">
                          Connected projects include this file in their agent
                          state.
                        </p>
                      </div>

                      {sortedProjects.length > 1 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={bulkBusy || Boolean(busyProjectId)}
                            onClick={() => void handleBulkConnect(true)}
                            className="text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer disabled:opacity-40"
                          >
                            Connect all
                          </button>
                          {selectedFile.projectIds.length > 0 && (
                            <>
                              <span className="text-neutral-300 dark:text-neutral-700">
                                ·
                              </span>
                              <button
                                type="button"
                                disabled={bulkBusy || Boolean(busyProjectId)}
                                onClick={() => void handleBulkConnect(false)}
                                className="text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer disabled:opacity-40"
                              >
                                Disconnect all
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {sortedProjects.length === 0 ? (
                      <p className="text-xs text-neutral-400 dark:text-neutral-500">
                        No projects yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 border border-neutral-100 dark:border-neutral-800/80 rounded-lg overflow-hidden">
                        {sortedProjects.map((p) => {
                          const isConnected = connectedProjectSet.has(p.id);
                          const isBusy = busyProjectId === p.id || bulkBusy;
                          return (
                            <div
                              key={p.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-[#0a0a0a]"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onOpenProject(p.id)}
                                  className="text-sm font-medium text-neutral-900 dark:text-neutral-100 hover:underline truncate cursor-pointer text-left"
                                >
                                  {p.name}
                                </button>
                                {p.status !== "active" && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 text-neutral-500">
                                    {p.status}
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggle(p.id, isConnected)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                                  isConnected
                                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-85"
                                    : "border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 hover:text-black dark:hover:text-white"
                                }`}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isConnected ? (
                                  <Unlink className="w-3 h-3" />
                                ) : (
                                  <Link2 className="w-3 h-3" />
                                )}
                                <span>
                                  {isConnected ? "Connected" : "Connect"}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </div>
    </main>
  );
};
