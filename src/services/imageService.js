const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const invalidImage = () =>
  Object.assign(
    new Error("Choose a PNG, JPEG, or WebP photo smaller than 5 MB, or enter a photo URL."),
    { statusCode: 400 }
  );

export const resolveProfileImage = async (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw invalidImage();

  const normalized = value.trim();
  if (!normalized) return null;

  if (!normalized.startsWith("data:")) {
    let url;
    try {
      url = new URL(normalized);
    } catch {
      throw Object.assign(new Error("Enter a valid photo URL."), { statusCode: 400 });
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      throw Object.assign(new Error("Photo URLs must use HTTP or HTTPS."), { statusCode: 400 });
    }
    return normalized;
  }

  const dataUrl = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(normalized);
  if (!dataUrl || !SUPPORTED_IMAGE_TYPES.has(dataUrl[1]) || dataUrl[2].length % 4 !== 0) {
    throw invalidImage();
  }

  const image = Buffer.from(dataUrl[2], "base64");
  if (image.length === 0 || image.length > MAX_IMAGE_BYTES) throw invalidImage();

  const apiKey = process.env.IMGBB_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error("Photo uploads are not configured. Enter a photo URL or contact support."),
      { statusCode: 503 }
    );
  }

  let response;
  try {
    response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ image: dataUrl[2] }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw Object.assign(new Error("The photo upload service could not be reached. Try again or use a photo URL."), {
      statusCode: 502,
      cause: error,
    });
  }

  const result = await response.json().catch(() => ({}));
  const imageUrl = result?.data?.display_url || result?.data?.url;
  if (!response.ok || !result?.success || typeof imageUrl !== "string") {
    throw Object.assign(new Error("Photo upload failed. Try again or use a photo URL."), {
      statusCode: 502,
    });
  }

  return imageUrl;
};
