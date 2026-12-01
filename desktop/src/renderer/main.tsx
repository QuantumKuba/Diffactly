// Renderer entry: one WindowModel per window, wired to the menu and the system.
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { WindowModel } from "./app/WindowModel";
import { runCommand, currentMenuState } from "./app/commands";
import { fileOpeners, windowSetup, windowSheets } from "./app/extensions";
import { native } from "./lib/platform";
import { AppSheets } from "./views/AboutSheets";
import { updates } from "./model/UpdateChecker";
import "./features";

windowSheets.push(AppSheets);

const model = new WindowModel();
model.onEmpty = () => native.app.closeWindow();

native.app.onCommand((id) => runCommand(model, id));
native.app.onOpenFiles((paths) => openFiles(paths));

function openFiles(paths: string[]) {
  paths = paths.filter((p) => !fileOpeners.some((open) => open(model, p)));
  if (!paths.length) return;
  // A fresh tab gets the files; one already in use keeps its work and a new tab opens.
  const tab = model.selected.doc.isPristine ? model.selected : model.newTab();
  void tab.doc.openMany(paths);
}

// Keep the menu and the window title in step with the selected tab.
let last = "";
function sync() {
  const state = JSON.stringify(currentMenuState(model));
  if (state !== last) { last = state; native.app.setMenuState(JSON.parse(state)); }
  native.app.setTitle(model.doc.displayTabTitle);
}
model.subscribe(sync);
window.addEventListener("focus", () => { last = ""; sync(); });

for (const setup of windowSetup) setup(model);
native.app.pendingFiles().then((files) => { if (files.length) openFiles(files); });
updates.onUpdateAvailable = () => model.showSheet("updates");
updates.start();
sync();

// For the screenshot smoke tests (DIFFACTLY_EVAL scripts reach the models here).
(window as unknown as { __diffactly: unknown }).__diffactly = { model };

createRoot(document.getElementById("root")!).render(<App window={model} />);
