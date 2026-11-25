import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import "./index.css";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { api, getUser } from "./lib/api";

// Anything that throws outside React's own render cycle (a bad API response
// handled badly, a timer callback, a browser extension) doesn't reach
// ErrorBoundary below — React only catches errors inside its own tree. These
// two listeners are the net for everything else: they can't recover the
// page, but they report to the same error_log ErrorBoundary reports to (see
// its own comment) so a background failure shows up on Master Admin's
// per-business health page instead of only a console nobody but that one
// person will ever open (2026-09-15).
//
// Only errors that come from BillItUp's own code are reported (2026-11-25).
// Master Admin's log was filling up with "Cannot read properties of
// undefined (reading 'M_ID')" on every page of two different businesses,
// often eight copies in the same second. The name is not one this app's own
// code is known to define and it fired on every page, which most likely
// means a browser extension or another script injected into the page, and
// window "error" listens to all of those too. A report is now
// sent only when the failing script is served from this site, it carries the
// file and line it came from so the log shows where it happened, and the
// same message is sent at most once a minute (ten reports per page load).
const reportedAt = new Map();
let reportsSent = 0;

function ownScriptLocation(filename, lineno) {
  if (!filename) return null;
  try {
    const url = new URL(filename, window.location.href);
    if (url.origin !== window.location.origin) return null;
    return `${url.pathname}:${lineno || 0}`;
  } catch {
    return null;
  }
}

function stackIsOurs(stack) {
  if (typeof stack !== "string" || !stack) return false;
  if (/(chrome|moz|safari-web)-extension:\/\//i.test(stack)) return false;
  return stack.includes(window.location.origin);
}

function reportOnce(message, where) {
  if (!getUser()) return;
  const text = String(message || "Unhandled error").slice(0, 1500);
  const now = Date.now();
  if (reportsSent >= 10) return;
  if (now - (reportedAt.get(text) || 0) < 60000) return;
  reportedAt.set(text, now);
  reportsSent += 1;
  api.reportClientError(where ? `${text} [${where}]` : text, window.location.pathname);
}

window.addEventListener("error", (event) => {
  console.error("BillItUp: unhandled error", event.error || event.message);
  const where = ownScriptLocation(event.filename, event.lineno);
  if (!where) return;
  reportOnce(event.error?.message || event.message, where);
});
window.addEventListener("unhandledrejection", (event) => {
  console.error("BillItUp: unhandled promise rejection", event.reason);
  const reason = event.reason;
  if (reason && typeof reason === "object" && "stack" in reason && !stackIsOurs(reason.stack)) return;
  reportOnce(reason?.message || String(reason));
});

// A data router instead of the plain <BrowserRouter> App used to sit inside
// (2026-09-21). App keeps its own familiar <Routes>/<Route> tree entirely
// unchanged below, mounted as this one router's single splat route, so this
// swap is otherwise invisible, it exists only so UnsavedChangesGuard's
// useBlocker (which needs a real data router to intercept in-app navigation,
// unlike the browser's own beforeunload event, which fires regardless of
// which router is used) has one to attach to.
const router = createBrowserRouter([{ path: "*", Component: App }]);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  </StrictMode>,
);
