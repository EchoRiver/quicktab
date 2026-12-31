import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./explorer.css";

// Apply the cached theme class before React renders so light-theme users never see a dark flash.
try {
  const saved = window.localStorage.getItem("qt-theme");
  const dark =
    saved === "dark" ||
    (saved !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.add(dark ? "theme-dark" : "theme-light");
} catch {
  document.documentElement.classList.add("theme-dark");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
