// One file with everything in it: npx vite build -c preview/road3d/vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { fileURLToPath } from "node:url";
import site from "../../tailwind.config.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const front = fileURLToPath(new URL("../..", import.meta.url));

function oneFile() {
  return {
    name: "one-file",
    enforce: "post",
    generateBundle(_, bundle) {
      const html = bundle["index.html"];
      for (const [name, f] of Object.entries(bundle)) {
        if (name.endsWith(".js")) {
          html.source = html.source.replace(/<script type="module"[^>]*><\/script>/, "").replace("</body>", () => `<script type="module">${f.code.replaceAll("</script", "<\\/script")}</script></body>`);
          delete bundle[name];
        } else if (name.endsWith(".css")) {
          html.source = html.source.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${f.source}</style>`);
          delete bundle[name];
        }
      }
    },
  };
}

export default defineConfig({
  root: here,
  publicDir: false,
  assetsInclude: ["**/*.glb"],
  plugins: [react(), oneFile()],
  css: { postcss: { plugins: [tailwindcss({ ...site, content: [`${front}src/pages/Road*.jsx`, `${front}src/components/ui.jsx`, `${here}*.jsx`] }), autoprefixer()] } },
  build: { outDir: `${here}dist`, emptyOutDir: true, assetsInlineLimit: 1e8, chunkSizeWarningLimit: 5000, modulePreload: false },
});
