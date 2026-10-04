import express from "express";
import cors from "cors";
import { ENV } from "./src/config/env.js";
import { connectDB } from "./src/config/db.js";
import { errorHandler } from "./src/middlewares/errorHandler.js";
import leadsRouter from "./src/modules/leads/leads.routes.js";
import { Lead } from "./src/modules/leads/lead.model.js";

const app = express();

app.use(cors({ origin: "*" }));
app.use(express.json());

// Routes
app.use("/api/leads", leadsRouter);

// =========================================================================
// 🔥 1. META WEBHOOK VERIFICATION (GET HANDSHAKE)
// =========================================================================
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  const MY_VERIFY_TOKEN = "hfBERvvdqPKCNZbVZVwLjRpmfnhjQDAU";

  // Check if token matches
  if (mode === "subscribe" && token === MY_VERIFY_TOKEN) {
    console.log("⚡ [META WEBHOOK VERIFIED SUCCESSFULLY!]");
    return res.status(200).send(challenge); // Meta expects challenge string back
  }

  return res.sendStatus(403);
});

// =========================================================================
// 💬 2. CLIENT WHATSAPP REPLY RECEIVER (POST INCOMING MESSAGE)
// =========================================================================
app.post("/webhook", async (req, res) => {
  try {
    const body = req.body;

    if (body.object === "whatsapp_business_account") {
      const entry = body.entry?.[0];
      const changes = entry?.changes?.[0];
      const message = changes?.value?.messages?.[0];

      if (message) {
        const clientPhone = message.from; // Client ka WhatsApp number
        const replyText = message.text?.body || "[Media/Attachment]";

        console.log(`\n======================================================`);
        console.log(`💬 🔥 NEW CLIENT WHATSAPP REPLY RECEIVED!`);
        console.log(`📱 From Phone: +${clientPhone}`);
        console.log(`📝 Client Reply: "${replyText}"`);
        console.log(`======================================================\n`);

        // MongoDB mein us lead ka status update karein
        try {
          await Lead.findOneAndUpdate(
            { phone: new RegExp(clientPhone.slice(-10)) },
            { $set: { tag: "REPLIED: " + replyText } },
          );
        } catch (e) {
          console.warn("DB update note:", e.message);
        }
      }
    }

    // Meta expects 200 OK so it knows we received it
    return res.status(200).send("EVENT_RECEIVED");
  } catch (err) {
    return res.status(200).send("EVENT_RECEIVED");
  }
});

// Health Check
app.get("/health", (req, res) => {
  res.json({ status: "OK", server: "ECURVE AI Backend with Webhooks" });
});

app.use(errorHandler);

app.listen(ENV.PORT, async () => {
  console.log(`🚀 [BACKEND ONLINE] http://localhost:${ENV.PORT}`);
  await connectDB();
});
