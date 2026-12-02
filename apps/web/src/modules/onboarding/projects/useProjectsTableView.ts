import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_PROJECTS_VIEW, type ProjectsView } from "@service-hub/shared";
import { useProjectsView, useSaveProjectsView } from "../../../queries";

const SAVE_DELAY_MS = 600;

/**
 * The All Projects table's columns, sort, grouping and filters, saved to the
 * signed-in person's account as they change — so the table looks the same on
 * their next visit and in another browser.
 *
 * Until they change something, the view is whatever they saved last (or the
 * default). Changes are saved after a short pause, so clicking through several
 * columns sends one request; a change still pending when the page is left is
 * saved on the way out rather than lost.
 */
export function useProjectsTableView() {
  const saved = useProjectsView();
  const save = useSaveProjectsView();
  const [edited, setEdited] = useState<ProjectsView | null>(null);
  const view = edited ?? saved.data ?? DEFAULT_PROJECTS_VIEW;

  const pending = useRef<ProjectsView | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const { mutate } = save;

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (pending.current) mutate(pending.current);
    pending.current = null;
  }, [mutate]);

  useEffect(() => flush, [flush]);

  const update = useCallback((change: (current: ProjectsView) => ProjectsView) => {
    const next = change(view);
    setEdited(next);
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [view, flush]);

  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = null;
    setEdited(DEFAULT_PROJECTS_VIEW);
    mutate(null);
  }, [mutate]);

  const status: "loading" | "saving" | "saved" | "failed" | "idle" =
    saved.isPending ? "loading" : save.isPending ? "saving" : save.isError ? "failed" : save.isSuccess ? "saved" : "idle";

  return { view, update, reset, status, retry: () => mutate(view) };
}
