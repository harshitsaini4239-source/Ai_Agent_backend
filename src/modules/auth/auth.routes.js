import express from "express";
import { registerUser, authUser } from "./auth.controller.js";

const router = express.Router();

router.post("/signup", registerUser);
router.post("/login", authUser);

export default router;
