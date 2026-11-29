import express from "express";
import cors from "cors";
import { ENV } from "./src/config/env.js";
import { connectDB } from "./src/config/db.js";
import { errorHandler } from "./src/middlewares/errorHandler.js";
import leadsRouter from "./src/modules/leads/leads.routes.js";
import authRouter from "./src/modules/auth/auth.routes.js";
import invoicesRouter from "./src/modules/invoices/invoice.routes.js";
import promisesRouter from "./src/modules/promises/promises.routes.js";
import { startPromiseDeadlineReminderScheduler } from "./src/modules/promises/promise.service.js";
import {
  getWhatsappRepliesHistory,
  getWhatsappReplyMedia,
  processWhatsAppWebhook,
  verifyWhatsappWebhook,
} from "./src/modules/outreach/outreach.controller.js";

const app = express();

app.use(cors({ origin: "*" }));
app.use(express.json());

app.use("/api/auth", authRouter);
app.use("/api/leads", leadsRouter);
app.use("/api/invoices", invoicesRouter);
app.use("/api/promises", promisesRouter);

app.get("/webhook", verifyWhatsappWebhook);

app.post("/webhook", async (req, res) => {
  try {
    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    const changes = entries.flatMap((entry) =>
      Array.isArray(entry.changes) ? entry.changes : [],
    );
    console.log(
      "📨 WhatsApp webhook POST received:",
      JSON.stringify({
        object: req.body?.object || null,
        fields: changes.map((change) => change.field || "unknown"),
        messages: changes.reduce(
          (count, change) =>
            count +
            (Array.isArray(change.value?.messages)
              ? change.value.messages.length
              : 0),
          0,
        ),
        statuses: changes.reduce(
          (count, change) =>
            count +
            (Array.isArray(change.value?.statuses)
              ? change.value.statuses.length
              : 0),
          0,
        ),
      }),
    );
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

app.get("/api/whatsapp/media/:messageId", async (req, res) => {
  return getWhatsappReplyMedia(req, res);
});

app.get("/health", (req, res) => {
  res.json({ status: "OK", server: "ECURVE AI Backend with Webhooks" });
});

app.use(errorHandler);

const startServer = async () => {
  try {
    await connectDB();
    startPromiseDeadlineReminderScheduler();
    app.listen(ENV.PORT, () => {
      console.log(`🚀 [BACKEND ONLINE] http://localhost:${ENV.PORT}`);
    });
  } catch (err) {
    console.error("❌ [Backend Startup Error]:", err.message);
    process.exitCode = 1;
  }
};

startServer();
