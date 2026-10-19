import express from "express";
import { registerUser, authUser, changePassword } from "./auth.controller.js";

const router = express.Router();

router.post("/signup", registerUser);
router.post("/login", authUser);
router.post("/change-password", changePassword);

export default router;
