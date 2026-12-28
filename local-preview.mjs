import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import productsHandler from "./netlify/functions/public-products.mjs";

const root = path.resolve("public");

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1:8080");

    if (url.pathname === "/.netlify/functions/public-products") {
      const response = await productsHandler(
        new Request(url, { method: req.method, headers: req.headers })
      );

      const body = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(body);
    }

    if (url.pathname.startsWith("/.netlify/functions/")) {
      res.writeHead(404);
      return res.end("Function not available in local preview");
    }

    const requested = decodeURIComponent(url.pathname);
    const relative = requested === "/" ? "index.html" : requested.slice(1);
    const file = path.resolve(root, relative);

    if (!file.startsWith(root + path.sep) ||
        !fs.existsSync(file) ||
        !fs.statSync(file).isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }

    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".svg": "image/svg+xml"
    };

    res.writeHead(200, {
      "Content-Type": types[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store"
    });

    fs.createReadStream(file).pipe(res);
  } catch {
    res.writeHead(500);
    res.end("Local preview error");
  }
});

server.listen(8080, "127.0.0.1", () => {
  console.log("MISS BUSINESS LINK local preview is running.");
  console.log("Open http://127.0.0.1:8080");
  console.log("Read-only product API enabled; order API disabled.");
});
