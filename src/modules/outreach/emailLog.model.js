import mongoose from "mongoose";

const emailLogSchema = new mongoose.Schema(
  {
    recipientEmail: { type: String, required: true },
    recipientName: { type: String, default: "Business Partner" },
    category: { type: String, default: "Uncategorized" },
    subject: { type: String, required: true },
    message: { type: String },
    status: { type: String, enum: ["Success", "Failed"], default: "Success" },
    error: { type: String },
  },
  { timestamps: true }
);

export const EmailLog = mongoose.model("EmailLog", emailLogSchema);