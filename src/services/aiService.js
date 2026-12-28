import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const serviceError = (message, statusCode, cause) =>
  Object.assign(new Error(message, cause ? { cause } : undefined), { statusCode });

export const getAIRecommendations = async (query) => {
  const db = getDB();
  const listings = await db.collection("listings")
    .find({ status: "approved", storeId: { $exists: true }, deletedAt: null })
    .sort({ views: -1, createdAt: -1 })
    .limit(100)
    .toArray();

  const stopWords = new Set([
    "a", "an", "and", "alternative", "alternatives", "are", "can", "find", "for", "from", "i", "instead",
    "is", "item", "me", "not", "of", "or", "out", "please", "recommend", "similar", "some", "stock",
    "substitute", "substitutes", "the", "this", "to", "unavailable", "what", "with", "would",
  ]);
  const terms = String(query).toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 1 && !stopWords.has(term));
  const scored = listings.map((listing) => {
    let score = 0;
    const haystack = `${listing.title} ${listing.description}`.toLowerCase();
    terms.forEach((term) => {
      if (haystack.includes(term)) score += 1;
    });
    return { ...listing, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const storeIds = [...new Set(scored.map((item) => item.storeId?.toString()).filter(Boolean))].map((id) => new ObjectId(id));
  const stores = await db.collection("stores").find({ _id: { $in: storeIds }, isActive: true }).toArray();
  const storesById = new Map(stores.map((store) => [store._id.toString(), store]));
  const available = scored
    .filter((item) => item.stock > 0 && storesById.has(item.storeId?.toString()))
    .map((item) => ({
      ...item,
      store: storesById.get(item.storeId.toString()),
    }));
  const matches = available.filter((item) => item.score > 0).slice(0, 10);
  const unavailableCategories = new Set(
    scored
      .filter((item) => item.stock <= 0 && item.score > 0 && item.categoryId)
      .map((item) => item.categoryId.toString())
  );
  const alternatives = unavailableCategories.size
    ? available.filter((item) => unavailableCategories.has(item.categoryId?.toString())).slice(0, 10)
    : [];

  return {
    listings: matches.length ? matches : alternatives,
    catalogue: matches.length ? matches : alternatives.length ? alternatives : available.slice(0, 10),
  };
};

export const callGemini = async (message, listings, history = []) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw serviceError("The grocery assistant is not configured yet. Add GEMINI_API_KEY to the backend environment.", 503);
  }

  const catalog = listings.map((listing) => ({
    name: listing.title,
    description: String(listing.description || "").slice(0, 160),
    price: listing.discountPrice || listing.price,
    unit: listing.unit || "each",
    store: listing.store?.name || "Local store",
    stock: listing.stock,
  }));
  const systemInstruction = [
    "You are GreenBasket's grocery shopping assistant.",
    "Answer general grocery questions, suggest meal-based groceries, build practical weekly shopping lists, explain units and quantities, and suggest substitutions.",
    "When mentioning products currently available on GreenBasket, use only the provided catalogue. Do not invent product names, prices, stock, or stores.",
    "If the catalogue has no suitable match, say so clearly and still provide useful general grocery guidance.",
    "Keep responses concise, practical, and friendly. Do not present medical advice as a diagnosis.",
    `Current in-stock catalogue matches: ${JSON.stringify(catalog)}`,
  ].join("\n");
  const contents = [
    ...history.map((entry) => ({
      role: entry.sender === "bot" ? "model" : "user",
      parts: [{ text: entry.text }],
    })),
    { role: "user", parts: [{ text: message }] },
  ];

  let response;
  try {
    response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.5, maxOutputTokens: 500 },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    const messageText = error.name === "TimeoutError" || error.name === "AbortError"
      ? "The grocery assistant took too long to respond. Please try again."
      : "The grocery assistant could not be reached. Please try again shortly.";
    throw serviceError(messageText, 503, error);
  }

  if (response.status === 429) {
    throw serviceError("The grocery assistant has reached its usage limit. Please try again later.", 429);
  }
  if (!response.ok) {
    console.error("Gemini request failed with status", response.status);
    throw serviceError("The grocery assistant is temporarily unavailable. Please try again shortly.", 503);
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw serviceError("The grocery assistant returned an unreadable response. Please try again.", 502, error);
  }

  const reply = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!reply) {
    throw serviceError("The grocery assistant could not answer that request. Please try a different question.", 502);
  }

  return reply;
};
