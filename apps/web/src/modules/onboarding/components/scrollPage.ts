// The onboarding pages scroll inside the layout's `.content` panel, not the
// window, so `window.scrollTo` moves nothing. Every "back to the top" goes
// through here.
export const PAGE_SCROLLER = "content";

export function scrollPageToTop() {
  const panel = document.querySelector<HTMLElement>(`.${PAGE_SCROLLER}`);
  if (panel) panel.scrollTo({ top: 0 });
  else window.scrollTo({ top: 0 });
}
