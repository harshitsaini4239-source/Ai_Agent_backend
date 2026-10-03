import { Router } from "express";
import { getLeads, getCities, getCategories } from "./leads.controller.js";

const router = Router();

// 1. City Suggestions (GET)
router.get("/cities", getCities);

// 2. Category Suggestions (GET)
router.get("/categories", getCategories);

// 3. Business Leads Search (POST)
router.post("/search", getLeads);

export default router;
