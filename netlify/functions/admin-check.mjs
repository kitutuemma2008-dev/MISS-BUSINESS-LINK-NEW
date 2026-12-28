import { verifySession } from "./_shared/auth.mjs";

export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  const respond = (status, data) =>
    new Response(JSON.stringify(data), { status, headers });

  if (request.method !== "GET") {
    return respond(405, { error: "Method not allowed" });
  }

  const session = verifySession(request);

  if (!session) {
    return respond(401, { authenticated: false });
  }

  return respond(200, {
    authenticated: true,
    username: session.username
  });
};
