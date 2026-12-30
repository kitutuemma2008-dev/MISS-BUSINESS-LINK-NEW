import { randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { verifySession } from "./_shared/auth.mjs";

const BUCKET = "product-images";
const MAX_SIZE = 5 * 1024 * 1024;
const MAX_BODY = 8 * 1024;

const types = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const respond = (status, data) =>
  new Response(JSON.stringify(data), { status, headers });

export default async (request) => {
  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed" });
  }

  if (!verifySession(request)) {
    return respond(401, { error: "Admin login required" });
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

  const requestMimeType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (requestMimeType !== "application/json") {
    return respond(415, { error: "JSON content type required" });
  }

  const declaredLength = Number(
    request.headers.get("content-length") || 0
  );

  if (declaredLength > MAX_BODY) {
    return respond(413, { error: "Request too large" });
  }

  let raw = "";

  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        total += value.byteLength;

        if (total > MAX_BODY) {
          await reader.cancel();
          return respond(413, { error: "Request too large" });
        }

        raw += decoder.decode(value, { stream: true });
      }

      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }

  let data;

  try {
    data = JSON.parse(raw);
  } catch {
    return respond(400, { error: "Invalid JSON" });
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return respond(400, { error: "Invalid input" });
  }

  const contentType = data.contentType;
  const size = data.size;

  if (!Object.hasOwn(types, contentType)) {
    return respond(400, {
      error: "Only JPEG, PNG and WebP images are allowed"
    });
  }

  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_SIZE
  ) {
    return respond(400, {
      error: "Image must be between 1 byte and 5 MB"
    });
  }

  const required = [
    "MBL_STORAGE_ACCESS_KEY_ID",
    "MBL_STORAGE_SECRET_ACCESS_KEY",
    "AWS_ENDPOINT_URL_S3",
    "MBL_STORAGE_REGION"
  ];

  const missing = required.filter(key => !process.env[key]?.trim());

  if (missing.length) {
    return respond(503, {
      error: "Image storage is not configured",
      missing
    });
  }

  try {
    const endpoint = process.env.AWS_ENDPOINT_URL_S3.replace(/\/+$/, "");
    const endpointUrl = new URL(endpoint);

    if (
      endpointUrl.protocol !== "https:" ||
      !endpointUrl.hostname ||
      endpointUrl.username ||
      endpointUrl.password ||
      endpointUrl.pathname !== "/" ||
      endpointUrl.search ||
      endpointUrl.hash
    ) {
      return respond(503, {
        error: "Image storage endpoint is invalid"
      });
    }

    const s3 = new S3Client({
      endpoint,
      region: process.env.MBL_STORAGE_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.MBL_STORAGE_ACCESS_KEY_ID,
        secretAccessKey: process.env.MBL_STORAGE_SECRET_ACCESS_KEY
      }
    });

    const key = `products/${randomUUID()}.${types[contentType]}`;

    const signed = await createPresignedPost(s3, {
      Bucket: BUCKET,
      Key: key,
      Expires: 300,
      Fields: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable"
      },
      Conditions: [
        ["content-length-range", 1, MAX_SIZE],
        ["eq", "$Content-Type", contentType],
        ["eq", "$Cache-Control", "public, max-age=31536000, immutable"]
      ]
    });

    return respond(200, {
      upload: signed,
      imageUrl: `${endpoint}/${BUCKET}/${key}`
    });

  } catch {
    return respond(500, {
      error: "Could not prepare image upload"
    });
  }
};
