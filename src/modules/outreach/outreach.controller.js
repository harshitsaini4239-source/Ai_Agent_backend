import { WhatsappLog } from "./whatsappLog.model.js";
import { Lead } from "../leads/lead.model.js";
import {
  getWhatsAppTemplates,
  getWhatsAppMedia,
  sendWhatsAppMessage,
} from "./outreach.service.js";
import { ENV } from "../../config/env.js";
import { Invoice } from "../invoices/invoice.model.js";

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
    case "image":
    case "video":
    case "audio":
    case "document":
    case "sticker": {
      const payload = message[message.type];
      const caption = typeof payload?.caption === "string" ? payload.caption : null;
      const filename = typeof payload?.filename === "string" ? payload.filename : null;
      return caption || filename || `[${message.type}]`;
    }
    case "location": {
      const location = message.location;
      if (!location) return "[Location]";
      const label =
        typeof location.name === "string" && location.name.trim()
          ? location.name.trim()
          : typeof location.address === "string" && location.address.trim()
            ? location.address.trim()
            : null;
      if (label) return `📍 ${label}`;
      return `[Location: ${location.latitude}, ${location.longitude}]`;
    }
    case "contacts": {
      const names = (message.contacts || [])
        .map((contact) =>
          contact.name?.formatted_name ||
          contact.name?.first_name ||
          contact.name?.name ||
          null,
        )
        .filter(Boolean);
      return names.length ? `[Contact: ${names.join(", ")}]` : "[Contact]";
    }
    case "reaction":
      return message.reaction?.emoji
        ? `Reaction: ${message.reaction.emoji}`
        : "[Reaction removed]";
    default:
      return `[${message.type || "Unknown"} message]`;
  }
};

const getWhatsAppMediaDetails = (message) => {
  if (
    !["image", "video", "audio", "document", "sticker"].includes(message.type)
  ) {
    return null;
  }

  const media = message[message.type];
  if (!media || typeof media.id !== "string") return null;

  return {
    id: media.id,
    type: message.type,
    mimeType: media.mime_type || null,
    filename: media.filename || null,
    sha256: media.sha256 || null,
    caption: media.caption || null,
  };
};

const getWhatsAppLocationDetails = (message) =>
  message.type === "location" && message.location
    ? {
        latitude: message.location.latitude,
        longitude: message.location.longitude,
        name: message.location.name || null,
        address: message.location.address || null,
      }
    : null;

const getWhatsAppReactionDetails = (message) =>
  message.type === "reaction" && message.reaction
    ? {
        messageId: message.reaction.message_id || null,
        emoji: message.reaction.emoji || null,
      }
    : null;

const getWhatsAppContactDetails = (message) =>
  message.type === "contacts" ? message.contacts || null : null;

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
    const deliveryError = (status.errors || [])
      .map((error) => error.title || error.message || error.code)
      .filter(Boolean)
      .join("; ");
    const invoiceUpdate = {
      whatsappDeliveryStatus: status.status,
      whatsappDeliveryUpdatedAt: update.deliveryStatusUpdatedAt,
      whatsappDeliveryError:
        status.status === "failed"
          ? deliveryError || "WhatsApp delivery failed"
          : null,
    };
    if (status.status === "failed") {
      invoiceUpdate.whatsappStatus = "Failed";
      invoiceUpdate.whatsappError = invoiceUpdate.whatsappDeliveryError;
    }
    await Invoice.updateOne(
      { whatsappMessageId: status.id },
      { $set: invoiceUpdate },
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
    const media = getWhatsAppMediaDetails(message);
    const location = getWhatsAppLocationDetails(message);
    const reaction = getWhatsAppReactionDetails(message);
    const contacts = getWhatsAppContactDetails(message);
    const context =
      message.context && typeof message.context === "object"
        ? {
            id: message.context.id || null,
            from: message.context.from || null,
            forwarded: message.context.forwarded || false,
            frequentlyForwarded:
              message.context.frequently_forwarded || false,
            repliedMessageId: message.context.id || null,
          }
        : null;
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
          messageType: message.type || "unknown",
          messageTimestamp: message.timestamp
            ? new Date(Number(message.timestamp) * 1000)
            : new Date(),
          context,
          location,
          reaction,
          contacts,
          status: "Success",
          direction: "inbound",
          media,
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
      .select(
        "_id messageId name phone message messageType messageTimestamp context location reaction contacts direction status media createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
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
        messageType: log.messageType || "unknown",
        messageTimestamp: log.messageTimestamp,
        context: log.context,
        location: log.location,
        reaction: log.reaction,
        contacts: log.contacts,
        direction: log.direction,
        status: log.status,
        media: log.media?.id
          ? {
              type: log.media.type,
              mimeType: log.media.mimeType,
              filename: log.media.filename,
              caption: log.media.caption,
              url: `/api/whatsapp/media/${encodeURIComponent(log.messageId)}`,
            }
          : null,
        createdAt: log.createdAt,
      })),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

export const getWhatsappReplyMedia = async (req, res) => {
  try {
    const log = await WhatsappLog.findOne({
      messageId: req.params.messageId,
      direction: "inbound",
    })
      .select("media")
      .lean();

    if (!log?.media?.id) {
      return res.status(404).json({
        success: false,
        message: "Media not found for this WhatsApp message",
      });
    }

    const { stream, mimeType, filename } = await getWhatsAppMedia(log.media.id);
    const safeFilename = (filename || `whatsapp-${log.media.type}`)
      .replace(/[\r\n"\\/]/g, "_")
      .slice(0, 180);
    const disposition =
      ["image", "video", "audio"].includes(log.media.type)
        ? "inline"
        : "attachment";

    res.setHeader(
      "Content-Type",
      mimeType || log.media.mimeType || "application/octet-stream",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${safeFilename}"`,
    );
    stream.on("error", (err) => {
      console.error("WhatsApp media stream failed:", err.message);
      if (!res.headersSent) {
        res
          .status(502)
          .json({ success: false, message: "Media download failed" });
      } else {
        res.destroy(err);
      }
    });
    return stream.pipe(res);
  } catch (err) {
    console.error("WhatsApp media fetch failed:", err.response?.data || err.message);
    return res.status(err.response ? 502 : 503).json({
      success: false,
      message: err.response?.data?.error?.message || err.message,
    });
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
  const {
    to,
    templateName,
    languageCode = "en",
    components = [],
    category = "Uncategorized",
  } = req.body || {};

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
      category:
        typeof category === "string" && category.trim()
          ? category.trim()
          : "Uncategorized",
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
