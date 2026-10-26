import { WhatsappLog } from "./whatsappLog.model.js";
import { Lead } from "../leads/lead.model.js";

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

export const processWhatsAppIncomingMessages = async (body) => {
  if (body.object !== "whatsapp_business_account") return;

  const messages = (body.entry || []).flatMap((entry) =>
    (entry.changes || []).flatMap((change) => {
      const value = change.value;
      return (value?.messages || []).map((message) => ({
        message,
        senderName: value.contacts?.find(
          (contact) => contact.wa_id === message.from,
        )?.profile?.name,
      }));
    }),
  );

  for (const { message, senderName } of messages) {
    if (!message.id || !message.from) {
      console.warn("⚠️ WhatsApp inbound message missing ID or sender phone");
      continue;
    }

    const messageBody =
      message.text?.body ||
      message.button?.text ||
      message.interactive?.button_reply?.title ||
      message.interactive?.list_reply?.title ||
      "[Media / Non-text Message]";

    await WhatsappLog.findOneAndUpdate(
      { messageId: message.id },
      {
        $set: {
          phone: message.from,
          name: senderName || "Customer",
          message: messageBody,
          status: "Success",
          direction: "inbound",
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    const escapedPhoneSuffix = message.from
      .slice(-10)
      .split("")
      .map((digit) => digit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\D*");
    const leadResult = await Lead.updateOne(
      { phone: { $regex: `${escapedPhoneSuffix}$` } },
      { $set: { tag: `REPLIED: ${messageBody}` } },
    );

    console.log(
      `📩 WhatsApp reply received from ${message.from}; saved. Matched lead: ${leadResult.matchedCount > 0}`,
    );
  }
};

export const processWhatsAppWebhook = async (body) => {
  await processWhatsAppStatuses(body);
  await processWhatsAppIncomingMessages(body);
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
    await processWhatsAppWebhook(req.body);
    return res.status(200).send("EVENT_RECEIVED");
  } catch (err) {
    console.error("❌ Webhook Error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
};

// 3. Frontend ke liye API jo saare replies dikhayegi
export const getWhatsappRepliesHistory = async (req, res) => {
  try {
    const logs = await WhatsappLog.find({ direction: "inbound" }).sort({
      createdAt: -1,
    });
    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
