import axios from "axios";
import nodemailer from "nodemailer";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ENV } from "../../config/env.js";

// 1. Gemini AI se Pitch Generate karna
export const generatePitchService = async (businessName, category, rating) => {
  try {
    const genAI = new GoogleGenerativeAI(ENV.AI_API_KEY);
    const model = genAI.getGenerativeModel({ model: ENV.AI_MODEL });

    const prompt = `Write a high-converting, professional 2-sentence B2B cold outreach pitch for ${businessName}.
They operate in "${category}" with a ${rating} star rating on Google.
Pitch our ECURVE AI lead generation agent system to help them acquire 3x more appointments.
Keep it direct, confident and under 50 words. Do not use hashtags or quotation marks.`;

    const result = await model.generateContent(prompt);
    const pitch = result.response.text().trim();
    return pitch;
  } catch (err) {
    console.warn("AI Pitch generation fallback used:", err.message);
    return `Hello ${businessName}! Noticed your impressive ${rating}★ reputation in ${category}. ECURVE AI helps top brands automate client pipelines and 3x monthly appointments. Let's connect!`;
  }
};

// 2. WhatsApp message bhejna (Meta Cloud API)
export const sendWhatsAppMessage = async (toPhone, message) => {
  try {
    const cleanPhone = String(toPhone).replace(/\D/g, "");
    const url = `https://graph.facebook.com/v20.0/${ENV.WHATSAPP.PHONE_ID}/messages`;

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "text",
      text: { body: message },
    };

    const res = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${ENV.WHATSAPP.TOKEN}`,
        "Content-Type": "application/json",
      },
    });

    return { success: true, data: res.data };
  } catch (err) {
    return { success: false, error: err.response?.data || err.message };
  }
};

// 3. Email bhejna (Gmail SMTP via Nodemailer)
export const sendEmailMessage = async (toEmail, subject, textMessage) => {
  try {
    const transporter = nodemailer.createTransport({
      host: ENV.SMTP.HOST,
      port: ENV.SMTP.PORT,
      secure: false,
      auth: {
        user: ENV.SMTP.USER,
        pass: ENV.SMTP.PASS,
      },
    });

    const info = await transporter.sendMail({
      from: `"${ENV.SMTP.FROM_NAME}" <${ENV.SMTP.FROM_EMAIL}>`,
      to: toEmail,
      subject: subject || "Strategic Growth Opportunity - ECURVE AI",
      text: textMessage,
    });

    return { success: true, messageId: info.messageId };
  } catch (err) {
    return { success: false, error: err.message };
  }
};
