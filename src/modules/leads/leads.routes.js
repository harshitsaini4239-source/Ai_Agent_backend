import { Router } from "express";
import { getLeads } from "./leads.controller.js";

const router = Router();

// Endpoint: POST /api/leads/search
router.post("/search", getLeads);

export default router;
