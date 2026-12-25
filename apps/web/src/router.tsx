import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree";
import { PageLoading } from "./components/PageLoading";
import { PAGE_SCROLLER } from "./modules/onboarding/components/scrollPage";


// A new page starts at the top and back/forward returns to where the reader
// was. The hub and Patch scroll the document; Onboarding scrolls its `.content`
// panel (PAGE_SCROLLER), which must be named here: the router restores the
// panel's position on every navigation, so resetting it from the layout was
// undone and each wizard step opened at its end.
export const router = createRouter({
  routeTree,
  scrollRestoration: true,
  scrollToTopSelectors: ["window", `.${PAGE_SCROLLER}`],
  defaultPendingComponent: PageLoading,
  defaultPendingMs: 400,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
