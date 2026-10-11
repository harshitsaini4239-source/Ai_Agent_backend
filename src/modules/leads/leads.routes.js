import { Router } from "express";
import multer from "multer";
import {
  getLeads,
  getCities,
  getCategories,
  generatePitch,
  sendBulkOutreachController,
  getSentEmailsHistory,
} from "./leads.controller.js";

// Outreach controller se webhook functions import karein
import {
  verifyWhatsappWebhook,
  receiveWhatsappWebhook,
  getWhatsappRepliesHistory,
} from "../outreach/outreach.controller.js";

import { protect } from "../../middlewares/auth.middleware.js";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.get("/cities", protect, getCities);
router.get("/categories", protect, getCategories);
router.post("/search", protect, getLeads);
router.post("/generate-pitch", protect, generatePitch);

router.post(
  "/outreach",
  protect,
  upload.single("banner"),
  sendBulkOutreachController,
);

router.get("/outreach/history", protect, getSentEmailsHistory);

// ==========================================
// 🟢 WHATSAPP WEBHOOK & REPLIES ROUTES
// ==========================================

// 1. Meta verification ke liye (GET)
router.get("/whatsapp/webhook", verifyWhatsappWebhook);

// 2. User ke replies receive karne ke liye (POST - Called by Meta)
router.post("/whatsapp/webhook", receiveWhatsappWebhook);

// 3. Frontend par replies ki list dikhane ke liye (GET)
router.get("/whatsapp/replies", protect, getWhatsappRepliesHistory);

export default router;
