import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { MotionConfig } from "framer-motion";
import "./index.css";
import App from "./App";

const container = document.getElementById("root")!;
const tree = (
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>
);

const currentRoute = (window.location.pathname.replace(/\/+$/, "") || "/") === "/diff" ? "/diff" : "/";
const prerenderedRoute = container.getAttribute("data-route");

if (prerenderedRoute === currentRoute && container.hasChildNodes()) {
  hydrateRoot(container, tree);
} else {
  createRoot(container).render(tree);
}
