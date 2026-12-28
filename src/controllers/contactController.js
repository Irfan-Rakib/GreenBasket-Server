import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as contactService from "../services/contactService.js";

export const submitContact = asyncHandler(async (req, res) => {
  const result = await contactService.submitContact(req.body);
  ApiResponse.success(res, result, "Message sent", 201);
});

export const subscribeNewsletter = asyncHandler(async (req, res) => {
  const result = await contactService.subscribeNewsletter(req.body?.email);
  ApiResponse.success(res, result, "Subscribed");
});