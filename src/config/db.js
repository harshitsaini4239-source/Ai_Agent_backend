import mongoose from "mongoose";
import { ENV } from "./env.js";
import { ensureWhatsAppLogIndexes } from "../modules/outreach/whatsappLog.model.js";

export const connectDB = async () => {
  try {
    const conn = await mongoose.connect(ENV.MONGO_URI);
    await ensureWhatsAppLogIndexes();
    console.log(`⚡ [MongoDB] Connected: ${conn.connection.host}`);
  } catch (err) {
    console.error("❌ [MongoDB Error]:", err.message);
    console.warn("⚠️ Tip: Check MONGO_URI in .env");
    throw err;
  }
};