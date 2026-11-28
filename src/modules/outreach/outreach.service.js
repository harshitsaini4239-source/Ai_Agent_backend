import axios from "axios";
import nodemailer from "nodemailer";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ENV } from "../../config/env.js";
import { EmailLog } from "./emailLog.model.js";

export const generatePitchService = async (businessName, category, rating) => {
  try {
    const genAI = new GoogleGenerativeAI(ENV.AI_API_KEY);
    const model = genAI.getGenerativeModel({ model: ENV.AI_MODEL });
    const prompt = `Write a short 2-sentence B2B pitch for ${businessName} in ${category}. Under 40 words.`;
    const result = await model.generateContent(prompt);
    return result.response.text().trim();
  } catch {
    return `Hello ${businessName}! ECURVE AI helps ${category} leaders 3x their monthly appointments.`;
  }
};

export const getWhatsAppTemplates = async () => {
  const { TOKEN, BUSINESS_ACCOUNT_ID } = ENV.WHATSAPP;
  if (!TOKEN || !BUSINESS_ACCOUNT_ID) {
    throw new Error(
      "WhatsApp template listing requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID",
    );
  }

  const url = `https://graph.facebook.com/v20.0/${BUSINESS_ACCOUNT_ID}/message_templates`;
  const templates = [];
  let after;

  do {
    const res = await axios.get(url, {
      headers: { Authorization: `Bearer ${TOKEN}` },
      params: {
        fields: "name,status,category,language,components",
        limit: 100,
        ...(after ? { after } : {}),
      },
      timeout: 8000,
    });

    templates.push(...(res.data.data || []));
    after = res.data.paging?.next
      ? res.data.paging.cursors?.after
      : null;
  } while (after);

  return templates;
};

export const getWhatsAppMedia = async (mediaId) => {
  const { TOKEN } = ENV.WHATSAPP;
  if (!TOKEN) {
    throw new Error("WhatsApp media download requires WHATSAPP_ACCESS_TOKEN");
  }

  const mediaResponse = await axios.get(
    `https://graph.facebook.com/v20.0/${encodeURIComponent(mediaId)}`,
    {
      headers: { Authorization: `Bearer ${TOKEN}` },
      timeout: 8000,
    },
  );
  const mediaUrl = new URL(mediaResponse.data.url);
  if (
    mediaUrl.protocol !== "https:" ||
    mediaUrl.hostname !== "lookaside.fbsbx.com"
  ) {
    throw new Error("WhatsApp returned an unexpected media download URL");
  }

  const fileResponse = await axios.get(mediaUrl.href, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    responseType: "stream",
    timeout: 15000,
  });

  return {
    stream: fileResponse.data,
    mimeType: fileResponse.headers["content-type"] || mediaResponse.data.mime_type,
    filename: mediaResponse.data.filename,
  };
};

export const uploadWhatsAppDocument = async (pdfBuffer, filename) => {
  const { TOKEN, PHONE_ID } = ENV.WHATSAPP;
  if (!TOKEN || !PHONE_ID) {
    throw new Error(
      "WhatsApp document upload requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID",
    );
  }

  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append(
    "file",
    new Blob([pdfBuffer], { type: "application/pdf" }),
    filename,
  );
  const response = await axios.post(
    `https://graph.facebook.com/v20.0/${PHONE_ID}/media`,
    form,
    {
      headers: { Authorization: `Bearer ${TOKEN}` },
      timeout: 15000,
      maxBodyLength: 10 * 1024 * 1024,
    },
  );

  if (typeof response.data?.id !== "string") {
    throw new Error("WhatsApp did not return an uploaded document ID");
  }
  return response.data.id;
};

export const sendWhatsAppMessage = async (
  toPhone,
  templateName = "ecurve_intro",
  { languageCode = "en", components = [] } = {},
) => {
  try {
    let cleanPhone = String(toPhone).replace(/\D/g, "");
    if (!cleanPhone) {
      return { success: false, error: "Invalid WhatsApp phone number" };
    }

    if (!ENV.WHATSAPP.TOKEN || !ENV.WHATSAPP.PHONE_ID) {
      return {
        success: false,
        error:
          "WhatsApp sending requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID",
      };
    }

    if (cleanPhone.startsWith("0")) {
      cleanPhone = "91" + cleanPhone.slice(1);
    } else if (cleanPhone.length === 10) {
      cleanPhone = "91" + cleanPhone;
    }

    const url = `https://graph.facebook.com/v20.0/${ENV.WHATSAPP.PHONE_ID}/messages`;

    let payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
    };

    payload.type = "template";
    payload.template = {
      name: templateName,
      language: { code: languageCode },
      ...(components.length ? { components } : {}),
    };

    const res = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${ENV.WHATSAPP.TOKEN}`,
        "Content-Type": "application/json",
      },
      timeout: 8000,
    });

    return {
      success: true,
      data: res.data,
    };
  } catch (err) {
    console.error(
      "❌ WhatsApp API Full Error:",
      JSON.stringify(err.response?.data, null, 2),
    );

    return {
      success: false,
      error: err.response?.data?.error?.message || err.message,
    };
  }
};

export const sendEmailMessage = async (
  toEmail,
  subject,
  textMessage,
  bannerFile,
  instagramLink = null,
  calendarLink = null,
  category = "Uncategorized",
) => {
  if (!toEmail || toEmail === "Not Available" || !toEmail.includes("@")) {
    return { success: false, error: "Invalid email" };
  }

  try {
    const smtpPort = Number(ENV.SMTP.PORT) || 587;
    const transporter = nodemailer.createTransport({
      host: ENV.SMTP.HOST || "smtp.gmail.com",
      port: smtpPort,
      secure: smtpPort === 465,
      family: 4,
      auth: {
        user: ENV.SMTP.USER,
        pass: ENV.SMTP.PASS,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });

    const whatsappNumber = "919711593712";
    const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
      "Hi ECURVE AI! I saw your email and want to discuss lead generation services.",
    )}`;

    const bannerHtml = bannerFile
      ? `
        <tr>
          <td align="center" style="padding: 0; background-color: #0f172a;">
            <img 
              src="cid:campaignBanner" 
              alt="Campaign Banner" 
              width="560" 
              style="width: 100%; height: auto; display: block; border-top-left-radius: 16px; border-top-right-radius: 16px;" 
            />
          </td>
        </tr>
      `
      : `
        <tr>
          <td align="center" style="background: linear-gradient(135deg, #0284c7, #1e1b4b); padding: 32px 20px; text-align: center;">
            <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.5px;">ECURVE AI</h1>
            <p style="color: #38bdf8; margin: 6px 0 0 0; font-size: 11px; text-transform: uppercase; font-weight: 700; letter-spacing: 1.5px;">
              Autonomous Lead Generation Agent
            </p>
          </td>
        </tr>
      `;

    let actionButtonsHtml = `
      <div style="text-align: center; margin: 30px 0 10px 0;">
        <a href="${whatsappUrl}" target="_blank" style="background-color: #25D366; color: #ffffff; padding: 12px 24px; border-radius: 50px; text-decoration: none; font-size: 14px; font-weight: bold; display: inline-block; box-shadow: 0 4px 14px rgba(37,211,102,0.35); margin: 5px;">
          💬 Chat on WhatsApp
        </a>
    `;

    if (calendarLink) {
      actionButtonsHtml += `
        <a href="${calendarLink}" target="_blank" style="background-color: #1a73e8; color: #ffffff; padding: 12px 24px; border-radius: 50px; text-decoration: none; font-size: 14px; font-weight: bold; display: inline-block; box-shadow: 0 4px 14px rgba(26,115,232,0.35); margin: 5px;">
          📅 Schedule Meeting
        </a>
      `;
    }

    if (instagramLink) {
      actionButtonsHtml += `
        <a href="${instagramLink}" target="_blank" style="background-color: #e1306c; color: #ffffff; padding: 12px 24px; border-radius: 50px; text-decoration: none; font-size: 14px; font-weight: bold; display: inline-block; box-shadow: 0 4px 14px rgba(225,48,108,0.35); margin: 5px;">
          📸 Instagram Profile
        </a>
      `;
    }

    actionButtonsHtml += `
        <p style="margin: 12px 0 0 0; font-size: 11px; color: #94a3b8;">
          Connect with our Team Instantly
        </p>
      </div>
    `;

    const htmlBody = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${subject}</title>
    </head>
    <body style="margin: 0; padding: 20px 10px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
      
      <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 560px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
        
        ${bannerHtml}

        <tr>
          <td style="padding: 30px 25px; color: #334155; font-size: 15px; line-height: 1.65;">
            <div style="margin: 0 0 25px 0;">
              ${textMessage.replace(/\n/g, "<br/>")}
            </div>

            ${actionButtonsHtml}
          </td>
        </tr>

        <tr>
          <td style="background-color: #f8fafc; padding: 15px; text-align: center; border-top: 1px solid #f1f5f9; font-size: 11px; color: #94a3b8;">
            &copy; ${new Date().getFullYear()} ECURVE Digital Private Limited. All rights reserved.
          </td>
        </tr>

      </table>

    </body>
    </html>
    `;

    const mailOptions = {
      from: `"${ENV.SMTP.FROM_NAME || "EcurveDigital"}" <${ENV.SMTP.FROM_EMAIL || ENV.SMTP.USER}>`,
      to: toEmail,
      subject: subject || "ECURVE AI Outreach",
      text: textMessage,
      html: htmlBody,
    };

    if (bannerFile && bannerFile.buffer) {
      mailOptions.attachments = [
        {
          filename: bannerFile.originalname || "banner.png",
          content: bannerFile.buffer,
          contentType: bannerFile.mimetype || "image/png",
          cid: "campaignBanner",
        },
      ];
    }

    const info = await transporter.sendMail(mailOptions);

    // 📝 Save Success Log to Database
    try {
      await EmailLog.create({
        recipientEmail: toEmail,
        recipientName: "Business Partner",
        category: category || "Uncategorized",
        subject: subject || "ECURVE AI Outreach",
        message: textMessage,
        status: "Success",
      });
    } catch (dbErr) {
      console.error("Failed to save email log:", dbErr.message);
    }

    return { success: true, messageId: info.messageId };
  } catch (err) {
    // 📝 Save Failed Log to Database
    try {
      await EmailLog.create({
        recipientEmail: toEmail,
        category: category || "Uncategorized",
        subject: subject || "ECURVE AI Outreach",
        message: textMessage,
        status: "Failed",
        error: err.message,
      });
    } catch (ignored) {}

    return { success: false, error: err.message };
  }
};
