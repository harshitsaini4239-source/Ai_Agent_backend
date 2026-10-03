import { Router } from "express";
import {
  getLeads,
  getCities,
  getCategories,
  generatePitch,
  sendBulkOutreachController,
} from "./leads.controller.js";

const router = Router();

// 1. Search & Suggestions
router.get("/cities", getCities);
router.get("/categories", getCategories);
router.post("/search", getLeads);

// 2. 🔥 AI Pitch Generation Endpoint
router.post("/generate-pitch", generatePitch);

// 3. 🔥 Bulk Outreach Endpoint
router.post("/outreach", sendBulkOutreachController);

export default router;
