import axios from "axios";
import nodemailer from "nodemailer";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ENV } from "../../config/env.js";

// =========================================================================
// 1. Gemini AI Pitch Generator
// =========================================================================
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

// =========================================================================
// 2. WhatsApp Sender (Meta Cloud API)
// =========================================================================
export const sendWhatsAppMessage = async (toPhone, message) => {
  try {
    let cleanPhone = String(toPhone).replace(/\D/g, "");
    if (cleanPhone.startsWith("0")) cleanPhone = "91" + cleanPhone.slice(1);
    else if (cleanPhone.length === 10) cleanPhone = "91" + cleanPhone;

    const url = `https://graph.facebook.com/v20.0/${ENV.WHATSAPP.PHONE_ID}/messages`;
    const res = await axios.post(
      url,
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "text",
        text: { body: message },
      },
      {
        headers: {
          Authorization: `Bearer ${ENV.WHATSAPP.TOKEN}`,
          "Content-Type": "application/json",
        },
        timeout: 5000,
      },
    );
    return { success: true, data: res.data };
  } catch (err) {
    return {
      success: false,
      error: err.response?.data?.error?.message || err.message,
    };
  }
};

// =========================================================================
// 3. 🔥 HTML Email Sender (With Uploaded Banner + WhatsApp Button)
// =========================================================================
export const sendEmailMessage = async (
  toEmail,
  subject,
  textMessage,
  bannerFile,
) => {
  if (!toEmail || toEmail === "Not Available" || !toEmail.includes("@")) {
    return { success: false, error: "Invalid email" };
  }

  try {
    console.log(`\n-----------------------------------------------------`);
    console.log(`📤 Sending HTML Email to: ${toEmail}`);
    console.log(
      `🖼️ Photo Attachment Attached:`,
      bannerFile
        ? `YES (${bannerFile.originalname} | ${bannerFile.mimetype})`
        : `NO (Gradient Banner)`,
    );

    const smtpPort = Number(ENV.SMTP.PORT) || 587;
    const transporter = nodemailer.createTransport({
      host: ENV.SMTP.HOST || "smtp.gmail.com",
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: ENV.SMTP.USER,
        pass: ENV.SMTP.PASS,
      },
      connectionTimeout: 5000,
      greetingTimeout: 5000,
    });

    const whatsappNumber = "919711593712";
    const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
      "Hi ECURVE AI! I saw your email and want to discuss lead generation services.",
    )}`;

    // Agar user ne photo upload ki hai toh inline image tag banayein
    const bannerHtml = bannerFile
      ? `
        <tr>
          <td align="center" style="padding: 0; background-color: #0f172a;">
            <img 
              src="cid:campaignBanner" 
              alt="Campaign Banner" 
              width="560" 
              style="width: 100%; max-width: 560px; max-height: 260px; object-fit: cover; display: block; border-top-left-radius: 16px; border-top-right-radius: 16px;" 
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

    // Full HTML Design Body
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
        
        <!-- 1. PHOTO BANNER (UPLOADED OR GRADIENT) -->
        ${bannerHtml}

        <!-- 2. MESSAGE CONTENT -->
        <tr>
          <td style="padding: 30px 25px; color: #334155; font-size: 15px; line-height: 1.65;">
            <div style="margin: 0 0 25px 0;">
              ${textMessage.replace(/\n/g, "<br/>")}
            </div>

            <!-- 3. BADA SA GREEN WHATSAPP BUTTON (CLICK-TO-CHAT) -->
            <div style="text-align: center; margin: 30px 0 10px 0;">
              <a href="${whatsappUrl}" target="_blank" style="background-color: #25D366; color: #ffffff; padding: 15px 32px; border-radius: 50px; text-decoration: none; font-size: 15px; font-weight: bold; display: inline-block; box-shadow: 0 4px 14px rgba(37,211,102,0.35);">
                💬 Chat on WhatsApp (Click Here)
              </a>
              <p style="margin: 8px 0 0 0; font-size: 11px; color: #94a3b8;">
                Direct 1-Click WhatsApp Connect with our Team
              </p>
            </div>
          </td>
        </tr>

        <!-- 4. FOOTER -->
        <tr>
          <td style="background-color: #f8fafc; padding: 15px; text-align: center; border-top: 1px solid #f1f5f9; font-size: 11px; color: #94a3b8;">
            &copy; ${new Date().getFullYear()} ECURVE Digital Private Limited. All rights reserved.
          </td>
        </tr>

      </table>

    </body>
    </html>
    `;

    // Mail Options
    const mailOptions = {
      from: `"${ENV.SMTP.FROM_NAME || "EcurveDigital"}" <${ENV.SMTP.FROM_EMAIL || ENV.SMTP.USER}>`,
      to: toEmail,
      subject: subject || "ECURVE AI Outreach",
      text: textMessage,
      html: htmlBody,
    };

    // 🔥 Inline CID Attachment (With exact contentType)
    if (bannerFile && bannerFile.buffer) {
      mailOptions.attachments = [
        {
          filename: bannerFile.originalname || "banner.png",
          content: bannerFile.buffer,
          contentType: bannerFile.mimetype || "image/png", // 👈 Essential for Gmail to show inline!
          cid: "campaignBanner", // Matches <img src="cid:campaignBanner">
        },
      ];
    }

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ [HTML Email Delivered] MessageId: ${info.messageId}`);
    console.log(`-----------------------------------------------------\n`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.error("Email Error:", err.message);
    return { success: false, error: err.message };
  }
};
