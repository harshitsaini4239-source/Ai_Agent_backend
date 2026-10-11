import { Router } from "express";
import multer from "multer";
import {
  getLeads,
  getCities,
  getCategories,
  generatePitch,
  sendBulkOutreachController,
  getSentEmailsHistory, // <-- Imported
} from "./leads.controller.js";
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

// 📬 Naya route email history fetch karne ke liye
router.get("/outreach/history", protect, getSentEmailsHistory);

export default router;
