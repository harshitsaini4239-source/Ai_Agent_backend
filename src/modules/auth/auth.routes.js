import express from "express";
import { registerUser, authUser, resetPassword } from "./auth.controller.js";
import { protect } from "../../middlewares/auth.middleware.js";

const router = express.Router();

router.post("/signup", registerUser);
router.post("/login", authUser);
router.post("/reset-password", protect, resetPassword);

export default router;
