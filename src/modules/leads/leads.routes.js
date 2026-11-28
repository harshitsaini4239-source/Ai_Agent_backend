import { Router } from "express";
import multer from "multer";
import {
  getLeads,
  getCities,
  getCategories,
  generatePitch,
  sendBulkOutreachController,
  getSentEmailsHistory,
  getSentWhatsAppHistory,
} from "./leads.controller.js";

import {
  verifyWhatsappWebhook,
  receiveWhatsappWebhook,
  getWhatsappRepliesHistory,
  getWhatsappReplyMedia,
  getWhatsAppTemplatesController,
  sendWhatsAppTemplateController,
} from "../outreach/outreach.controller.js";
import { getOutreachStats } from "../outreach/outreachStats.controller.js";
import { getOutreachHistory } from "../outreach/outreachHistory.controller.js";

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
router.get("/outreach/whatsapp-history", protect, getSentWhatsAppHistory);
router.get("/outreach/logs", protect, getOutreachHistory);
router.get("/outreach/stats", protect, getOutreachStats);
router.get("/whatsapp/templates", protect, getWhatsAppTemplatesController);
router.post("/whatsapp/send", protect, sendWhatsAppTemplateController);

router.get("/whatsapp/webhook", verifyWhatsappWebhook);
router.post("/whatsapp/webhook", receiveWhatsappWebhook);
router.get("/whatsapp/replies", protect, getWhatsappRepliesHistory);
router.get("/whatsapp/media/:messageId", protect, getWhatsappReplyMedia);

export default router;
