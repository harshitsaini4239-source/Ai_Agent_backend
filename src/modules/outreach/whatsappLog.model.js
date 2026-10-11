import mongoose from "mongoose";

const whatsappLogSchema = new mongoose.Schema(
  {
    senderPhone: { type: String, required: true },
    senderName: { type: String, default: "Customer" },
    messageBody: { type: String, required: true },
    messageId: { type: String, unique: true },
  },
  { timestamps: true },
);

export const WhatsappLog = mongoose.model("WhatsappLog", whatsappLogSchema);
