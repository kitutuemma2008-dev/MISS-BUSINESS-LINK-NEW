export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };

  const respond = (status, data, extra = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...headers, ...extra }
    });

  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed" });
  }

  try {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");

    if (!origin || !host || new URL(origin).host !== host) {
      return respond(403, { error: "Invalid origin" });
    }
  } catch {
    return respond(403, { error: "Invalid origin" });
  }

  return respond(200, { success: true }, {
    "Set-Cookie": "__Host-mbl_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"
  });
};
