import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as aiService from "../services/aiService.js";

const answerQuestion = async (message, history = []) => {
  const { listings, catalogue } = await aiService.getAIRecommendations(message);
  const reply = await aiService.callGemini(message, catalogue, history);
  return { reply, listings };
};

export const getAIRecommendations = asyncHandler(async (req, res) => {
  const message = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!message || message.length > 500) {
    return ApiResponse.error(res, "Enter a question of 1 to 500 characters", 400);
  }
  const answer = await answerQuestion(message);
  ApiResponse.success(res, answer, "AI recommendations fetched");
});

export const chat = asyncHandler(async (req, res) => {
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 500) {
    return ApiResponse.error(res, "Enter a question of 1 to 500 characters", 400);
  }

  const history = req.body?.history ?? [];
  if (!Array.isArray(history) || history.length > 10) {
    return ApiResponse.error(res, "Conversation history is invalid", 400);
  }
  for (const entry of history) {
    if (!["user", "bot"].includes(entry?.sender) || typeof entry?.text !== "string" || !entry.text.trim() || entry.text.length > 1200) {
      return ApiResponse.error(res, "Conversation history is invalid", 400);
    }
  }

  const answer = await answerQuestion(message, history.slice(-8));
  ApiResponse.success(res, answer, "AI response generated");
});
