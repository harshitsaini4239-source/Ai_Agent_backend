import dotenv from "dotenv";
dotenv.config();

export const ENV = {
  PORT: process.env.PORT || 6000,
  MONGO_URI: process.env.MONGO_URI,
  PROMISES_BOOTSTRAP_TOKEN: process.env.PROMISES_BOOTSTRAP_TOKEN,
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_MODEL: process.env.AI_MODEL || "gemini-1.5-flash",
  WHATSAPP: {
    TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    PHONE_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    BUSINESS_ACCOUNT_ID: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
    WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    ENABLED: process.env.ENABLE_WHATSAPP_OUTREACH === "true",
  },
  SMTP: {
    HOST: process.env.SMTP_HOST || "smtp.gmail.com",
    PORT: Number(process.env.SMTP_PORT) || 587,
    USER: process.env.SMTP_USER,
    PASS: process.env.SMTP_PASS,
    FROM_EMAIL: process.env.EMAIL_FROM_ADDRESS || "jitendra@ecurvedigital.in",
    FROM_NAME: process.env.EMAIL_FROM_NAME || "EcurveDigital",
  },
};
