import { Router } from "express";
import multer from "multer";
import {
  getLeads,
  getCities,
  getCategories,
  generatePitch,
  sendBulkOutreachController,
} from "./leads.controller.js";

const router = Router();

// Memory Storage: Photo seedha RAM memory mein aayegi (Max size: 5MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

// 1. Search & Suggestions Endpoints
router.get("/cities", getCities);
router.get("/categories", getCategories);
router.post("/search", getLeads);

// 2. AI Pitch Generation Endpoint
router.post("/generate-pitch", generatePitch);

// 3. 🔥 Bulk Outreach Endpoint (supports photo file upload on field "banner")
router.post("/outreach", upload.single("banner"), sendBulkOutreachController);

export default router;
