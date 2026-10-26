import { WhatsappLog } from "./whatsappLog.model.js";

export const processWhatsAppStatuses = async (body) => {
  if (body.object !== "whatsapp_business_account") return;

  const statuses = (body.entry || []).flatMap((entry) =>
    (entry.changes || []).flatMap((change) => change.value?.statuses || []),
  );

  for (const status of statuses) {
    if (!status.id || !status.status) {
      console.warn("⚠️ WhatsApp status webhook missing message ID or status");
      continue;
    }

    const update = {
      deliveryStatus: status.status,
      deliveryStatusUpdatedAt: status.timestamp
        ? new Date(Number(status.timestamp) * 1000)
        : new Date(),
      deliveryErrors: status.errors || [],
    };

    const result = await WhatsappLog.updateOne(
      { messageId: status.id },
      { $set: update },
    );

    if (result.matchedCount === 0) {
      console.warn(
        `⚠️ WhatsApp delivery status has no matching log for message ${status.id}`,
      );
    } else {
      console.log(
        `📨 WhatsApp message ${status.id}: ${status.status}${
          status.errors?.length
            ? ` (${status.errors.map((error) => error.title || error.message || error.code).join("; ")})`
            : ""
        }`,
      );
    }
  }
};

// 1. Meta Webhook Verification (GET Request - Jab aap Meta Developer Dashboard mein URL daalenge)
export const verifyWhatsappWebhook = (req, res) => {
  const VERIFY_TOKEN = "ecurve_secure_token_999"; // Aap apni marzi ka koi bhi token rakh sakte hain

  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode && token) {
    if (mode === "subscribe" && token === VERIFY_TOKEN) {
      console.log("✅ WHATSAPP WEBHOOK_VERIFIED");
      return res.status(200).send(challenge);
    } else {
      return res.sendStatus(403);
    }
  }
  return res.sendStatus(400);
};

// 2. Incoming Message Receiver (POST Request - Jab user WhatsApp par reply karega)
export const receiveWhatsappWebhook = async (req, res) => {
  try {
    const body = req.body;

    if (body.object === "whatsapp_business_account") {
      await processWhatsAppStatuses(body);
      const entry = body.entry?.[0];
      const changes = entry?.changes?.[0];
      const value = changes?.value;

      if (value?.messages && value.messages.length > 0) {
        const messageObj = value.messages[0];
        const senderPhone = messageObj.from; // User ka phone number
        const messageBody = messageObj.text?.body || "Media / Non-text Message";
        const messageId = messageObj.id;
        const senderName = value.contacts?.[0]?.profile?.name || "Customer";

        console.log(
          `📩 [WhatsApp Reply Received] From ${senderPhone} (${senderName}): ${messageBody}`,
        );

        // Database mein save karein (duplicate message save na ho isliye messageId check hogi)
        await WhatsappLog.findOneAndUpdate(
          { messageId },
          { senderPhone, senderName, messageBody, messageId },
          { upsert: true, new: true },
        );
      }
    }

    return res.status(200).send("EVENT_RECEIVED");
  } catch (err) {
    console.error("❌ Webhook Error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

// 3. Frontend ke liye API jo saare replies dikhayegi
export const getWhatsappRepliesHistory = async (req, res) => {
  try {
    const logs = await WhatsappLog.find().sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
