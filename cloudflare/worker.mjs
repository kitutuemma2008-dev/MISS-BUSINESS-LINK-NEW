import adminCheck from "../netlify/functions/admin-check.mjs";
import adminImageUpload from "../netlify/functions/admin-image-upload.mjs";
import adminLogin from "../netlify/functions/admin-login.mjs";
import adminLogout from "../netlify/functions/admin-logout.mjs";
import adminOrders from "../netlify/functions/admin-orders.mjs";
import adminProducts from "../netlify/functions/admin-products.mjs";
import posReceipt from "../netlify/functions/pos-receipt.mjs";
import posSale from "../netlify/functions/pos-sale.mjs";
import publicOrder from "../netlify/functions/public-order.mjs";
import publicProducts from "../netlify/functions/public-products.mjs";

const handlers = {
  "admin-check": adminCheck,
  "admin-image-upload": adminImageUpload,
  "admin-login": adminLogin,
  "admin-logout": adminLogout,
  "admin-orders": adminOrders,
  "admin-products": adminProducts,
  "pos-receipt": posReceipt,
  "pos-sale": posSale,
  "public-order": publicOrder,
  "public-products": publicProducts
};

function secureResponse(response, isApi) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (isApi) headers.set("Cache-Control", "no-store");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = "/.netlify/functions/";

    if (url.pathname.startsWith(prefix)) {
      const name = url.pathname.slice(prefix.length);
      const handler = handlers[name];

      if (!handler) {
        return secureResponse(
          Response.json({ error: "Function not found" }, { status: 404 }),
          true
        );
      }

      const headers = new Headers(request.headers);
      const clientIp = request.headers.get("CF-Connecting-IP");

      if (clientIp) {
        headers.set("x-nf-client-connection-ip", clientIp);
      }

      try {
        const forwardedRequest = new Request(request, { headers });
        const response = await handler(forwardedRequest);
        return secureResponse(response, true);
      } catch (error) {
        console.error("Backend function failed:", name, error);
        return secureResponse(
          Response.json({ error: "Internal server error" }, { status: 500 }),
          true
        );
      }
    }

    const response = await env.ASSETS.fetch(request);
    return secureResponse(response, false);
  }
};
