import { WhatsappLog } from "./whatsappLog.model.js";
import { Lead } from "../leads/lead.model.js";
import {
  getWhatsAppTemplates,
  sendWhatsAppMessage,
} from "./outreach.service.js";
import { ENV } from "../../config/env.js";

const getWhatsAppMessageBody = (message) => {
  switch (message.type) {
    case "text":
      return typeof message.text?.body === "string" ? message.text.body : null;
    case "button":
      return typeof message.button?.text === "string"
        ? message.button.text
        : null;
    case "interactive": {
      const reply =
        message.interactive?.button_reply?.title ||
        message.interactive?.list_reply?.title;
      return typeof reply === "string" ? reply : null;
    }
    default:
      return "[Media / Non-text Message]";
  }
};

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

    const messageBody = getWhatsAppMessageBody(message);
    if (messageBody === null) {
      console.warn(
        `⚠️ WhatsApp ${message.type || "unknown"} message has no text body`,
      );
      continue;
    }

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
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (!ENV.WHATSAPP.WEBHOOK_VERIFY_TOKEN) {
    console.error(
      "WhatsApp webhook verification failed: WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured",
    );
    return res.status(503).send("Webhook verification is not configured");
  }

  if (
    mode === "subscribe" &&
    token === ENV.WHATSAPP.WEBHOOK_VERIFY_TOKEN &&
    typeof challenge === "string"
  ) {
    console.log("✅ WHATSAPP WEBHOOK_VERIFIED");
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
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
    const logs = await WhatsappLog.find({ direction: "inbound" })
      .select("_id messageId name phone message direction status createdAt")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs.map((log) => ({
        id: log._id,
        messageId: log.messageId,
        name: log.name,
        phone: log.phone,
        message: log.message,
        direction: log.direction,
        status: log.status,
        createdAt: log.createdAt,
      })),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

export const getWhatsAppTemplatesController = async (req, res) => {
  try {
    const templates = await getWhatsAppTemplates();
    return res.status(200).json({
      success: true,
      count: templates.length,
      data: templates,
    });
  } catch (err) {
    console.error(
      "WhatsApp template fetch failed:",
      err.response?.data || err.message,
    );
    return res.status(err.response ? 502 : 503).json({
      success: false,
      message: err.response?.data?.error?.message || err.message,
    });
  }
};

export const sendWhatsAppTemplateController = async (req, res) => {
  const { to, templateName, languageCode = "en", components = [] } =
    req.body || {};

  if (
    typeof to !== "string" ||
    !to.replace(/\D/g, "") ||
    typeof templateName !== "string" ||
    !templateName.trim() ||
    typeof languageCode !== "string" ||
    !languageCode.trim() ||
    !Array.isArray(components)
  ) {
    return res.status(400).json({
      success: false,
      message:
        "to, templateName, languageCode, and an array of components are required",
    });
  }

  const result = await sendWhatsAppMessage(to, templateName.trim(), {
    languageCode: languageCode.trim(),
    components,
  });

  const successful = result.success === true;
  const responseMessageId = result.data?.messages?.[0]?.id;

  try {
    await WhatsappLog.create({
      phone: to.replace(/\D/g, ""),
      message: `WhatsApp template: ${templateName.trim()}`,
      messageId: responseMessageId,
      templateName: templateName.trim(),
      status: successful ? "Success" : "Failed",
      error: successful ? null : result.error || "Send failed",
    });
  } catch (err) {
    console.error("Failed to save WhatsApp template send log:", err.message);
  }

  return res.status(successful ? 200 : 502).json({
    success: successful,
    ...(successful
      ? { data: result.data }
      : { message: result.error || "WhatsApp template send failed" }),
  });
};
