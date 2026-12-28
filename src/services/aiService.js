import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const getAIRecommendations = async (query) => {
  const db = getDB();
  const listings = await db.collection("listings")
    .find({ status: "approved" })
    .limit(50)
    .toArray();

  const q = query.toLowerCase();
  const scored = listings.map((listing) => {
    let score = 0;
    const haystack = `${listing.title} ${listing.description}`.toLowerCase();
    q.split(" ").forEach((term) => {
      if (haystack.includes(term)) score += 1;
    });
    return { ...listing, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score > 0).slice(0, 10);
};

export const callGemini = async (message, listings) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      reply: "AI assistant is not configured. Please set GEMINI_API_KEY.",
      listings: [],
    };
  }

  try {
    const context = listings.map((l) => `- ${l.title}: ${l.description.substring(0, 100)}... $${l.price} (${l.condition})`).join("\n");
    const prompt = `You are GreenBasket Assistant, a helpful shopping assistant. The user asked: "${message}". 

Available approved listings:
${context || "No matching listings found."}

Reply helpfully. Only recommend real listings from the list above. Do not invent products or prices. Keep it concise.`;

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });

    if (!response.ok) throw new Error("Gemini API error");

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "I could not process your request.";

    return { reply: text, listings };
  } catch (err) {
    console.error("Gemini error:", err.message);
    return {
      reply: "AI assistant is temporarily unavailable. Please try again later.",
      listings: [],
    };
  }
};
