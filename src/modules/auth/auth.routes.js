import express from "express";
import { registerUser, authUser, resetPassword } from "./auth.controller.js";

const router = express.Router();

router.post("/signup", registerUser);
router.post("/login", authUser);
router.post("/reset-password", resetPassword);

export default router;
