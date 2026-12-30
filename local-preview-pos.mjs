import http from "node:http";
import fs from "node:fs";
import path from "node:path";

import adminCheck from "./netlify/functions/admin-check.mjs";
import adminLogin from "./netlify/functions/admin-login.mjs";
import adminLogout from "./netlify/functions/admin-logout.mjs";
import adminOrders from "./netlify/functions/admin-orders.mjs";
import adminImageUpload from "./netlify/functions/admin-image-upload.mjs";
import adminProducts from "./netlify/functions/admin-products.mjs";
import posSale from "./netlify/functions/pos-sale.mjs";
import posReceipt from "./netlify/functions/pos-receipt.mjs";
import productsHandler from "./netlify/functions/public-products.mjs";

const root = path.resolve("public");
const handlers = {
  "admin-check": adminCheck,
  "admin-login": adminLogin,
  "admin-logout": adminLogout,
  "admin-orders": adminOrders,
  "admin-image-upload": adminImageUpload,
  "admin-products": adminProducts,
  "pos-sale": posSale,
  "pos-receipt": posReceipt,
  "public-products": productsHandler
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1:8081");

    if (url.pathname.startsWith("/.netlify/functions/")) {
      const name = url.pathname.slice("/.netlify/functions/".length);
      const handler = handlers[name];

      if (!handler) {
        res.writeHead(404);
        return res.end("Function not available in POS preview");
      }

      const chunks = [];
      let size = 0;

      for await (const chunk of req) {
        size += chunk.length;
        if (size > 32768) {
          res.writeHead(413);
          return res.end("Request too large");
        }
        chunks.push(chunk);
      }

      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(body && req.method !== "GET" && req.method !== "HEAD"
          ? { body }
          : {})
      });

      const response = await handler(request);
      const responseHeaders = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();

      if (cookies.length) responseHeaders["Set-Cookie"] = cookies;

      res.writeHead(response.status, responseHeaders);
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    const requested = decodeURIComponent(url.pathname);
    const relative = requested === "/" ? "index.html" : requested.slice(1);
    const file = path.resolve(root, relative);

    if (
      !file.startsWith(root + path.sep) ||
      !fs.existsSync(file) ||
      !fs.statSync(file).isFile()
    ) {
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
      "Content-Type":
        types[path.extname(file).toLowerCase()] ||
        "application/octet-stream",
      "Cache-Control": "no-store"
    });

    fs.createReadStream(file).pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end("Local POS preview error");
  }
});

server.listen(8081, "127.0.0.1", () => {
  console.log("MISS BUSINESS LINK POS test preview is running.");
  console.log("Open http://127.0.0.1:8081");
  console.log("Functions use the configured test database.");
});
