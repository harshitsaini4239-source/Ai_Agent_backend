import express from "express";
import cors from "cors";
import { ENV } from "./src/config/env.js";
import { connectDB } from "./src/config/db.js";
import { errorHandler } from "./src/middlewares/errorHandler.js";
import leadsRouter from "./src/modules/leads/leads.routes.js";
import authRouter from "./src/modules/auth/auth.routes.js";
import { Lead } from "./src/modules/leads/lead.model.js";
import { processWhatsAppStatuses } from "./src/modules/outreach/outreach.controller.js";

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
    const body = req.body;

    if (body.object === "whatsapp_business_account") {
      await processWhatsAppStatuses(body);
      const entry = body.entry?.[0];
      const changes = entry?.changes?.[0];
      const message = changes?.value?.messages?.[0];

      if (message) {
        const clientPhone = message.from;
        const replyText = message.text?.body || "[Media/Attachment]";

        try {
          await Lead.findOneAndUpdate(
            { phone: new RegExp(clientPhone.slice(-10)) },
            { $set: { tag: "REPLIED: " + replyText } },
          );
        } catch (e) {}
      }
    }

    return res.status(200).send("EVENT_RECEIVED");
  } catch (err) {
    console.error("❌ WhatsApp webhook processing error:", err.message);
    return res.status(500).send("WEBHOOK_PROCESSING_FAILED");
  }
});

app.get("/api/whatsapp/replies", async (req, res) => {
  try {
    const repliedLeads = await Lead.find({ tag: { $regex: /^REPLIED:/ } }).sort(
      { updatedAt: -1 },
    );
    return res.status(200).json({ success: true, data: repliedLeads });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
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
