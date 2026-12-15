import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { AppStateProvider } from "./app-state";
import { PlayerProvider } from "./player";
import { RouterProvider, match, useRouter } from "./router";
import { BottomNav, MiniPlayer, Toast, Empty, Screen } from "./components/Chrome";
import { SignInSheet } from "./components/SignInSheet";
import { LiveScreen } from "./screens/Live";
import { ScheduleScreen } from "./screens/Schedule";
import { SubmitVenueScreen, VenueDetailScreen, VenuesScreen } from "./screens/Venues";
import { MoreScreen, installPrompt } from "./screens/More";
import { AdminScreen } from "./screens/Admin";
import { Link } from "./router";

function Routes() {
  const { path } = useRouter();
  if (path === "/" || path === "") return <LiveScreen />;
  if (path === "/schedule") return <ScheduleScreen />;
  if (path === "/venues") return <VenuesScreen />;
  if (path === "/venues/submit") return <SubmitVenueScreen />;
  const v = match("/venues/:id", path);
  if (v) return <VenueDetailScreen id={v.id} />;
  if (path === "/more") return <MoreScreen />;
  if (path === "/admin") return <AdminScreen />;
  return (
    <Screen title="Not found">
      <Empty>
        That page doesn't exist. <Link to="/">Go to the live player</Link>.
      </Empty>
    </Screen>
  );
}

function App() {
  return (
    <RouterProvider>
      <AppStateProvider>
        <PlayerProvider>
          <div className="app">
            <Routes />
            <MiniPlayer />
            <BottomNav />
            <SignInSheet />
            <Toast />
          </div>
        </PlayerProvider>
      </AppStateProvider>
    </RouterProvider>
  );
}

// Keep the browser's install prompt for the "Install the app" button.
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt.event = e;
  dispatchEvent(new Event("mw-install-ready"));
});

if ("serviceWorker" in navigator && window.isSecureContext) {
  addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker failed", err));
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
