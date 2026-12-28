import { createRoot } from "react-dom/client";

import { App } from "./shell/app.js";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
