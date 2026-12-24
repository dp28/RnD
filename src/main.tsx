import { Diary } from "./DiaryPage";
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { boot } from "./store";
import "./styles.css";

const diary = new URLSearchParams(location.search).has("diary");
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{diary ? <Diary /> : <App />}</React.StrictMode>,
);
if (!diary) void boot();
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
