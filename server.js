import express from "express";
import cors from "cors";
import { ENV } from "./src/config/env.js";
import { connectDB } from "./src/config/db.js";
import { errorHandler } from "./src/middlewares/errorHandler.js";
import leadsRouter from "./src/modules/leads/leads.routes.js";
import authRouter from "./src/modules/auth/auth.routes.js";
import {
  getWhatsappRepliesHistory,
  processWhatsAppWebhook,
} from "./src/modules/outreach/outreach.controller.js";

const app = express();

app.use(cors({ origin: "*" }));
app.use(express.json());

app.use("/api/auth", authRouter);
app.use("/api/leads", leadsRouter);

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  const MY_VERIFY_TOKEN = "hfBERvvdqPKCNZbVZVwLjRpmfnhjQDAU";

  if (mode === "subscribe" && token === MY_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

app.post("/webhook", async (req, res) => {
  try {
    await processWhatsAppWebhook(req.body);
    return res.status(200).send("EVENT_RECEIVED");
  } catch (err) {
    console.error("❌ WhatsApp webhook processing error:", err.message);
    return res.status(500).send("WEBHOOK_PROCESSING_FAILED");
  }
});

app.get("/api/whatsapp/replies", async (req, res) => {
  return getWhatsappRepliesHistory(req, res);
});

app.get("/health", (req, res) => {
  res.json({ status: "OK", server: "ECURVE AI Backend with Webhooks" });
});

app.use(errorHandler);

const startServer = async () => {
  try {
    await connectDB();
    app.listen(ENV.PORT, () => {
      console.log(`🚀 [BACKEND ONLINE] http://localhost:${ENV.PORT}`);
    });
  } catch (err) {
    console.error("❌ [Backend Startup Error]:", err.message);
    process.exitCode = 1;
  }
};

startServer();
