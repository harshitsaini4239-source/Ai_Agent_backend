import mongoose from "mongoose";

const whatsappLogSchema = new mongoose.Schema(
  {
    phone: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      default: "",
    },
    message: {
      type: String,
      default: "",
    },
    mediaUrl: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["Success", "Failed"],
      required: true,
    },
    error: {
      type: String,
      default: null,
    },
  },
  { timestamps: true },
);

const WhatsAppLog =
  mongoose.models.WhatsAppLog ||
  mongoose.model("WhatsAppLog", whatsappLogSchema);

export const WhatsappLog = WhatsAppLog;
export { WhatsAppLog };
export default WhatsAppLog;
