import mongoose from "mongoose";

const invoiceProfileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    companyName: { type: String, required: true, trim: true },
    address: { type: String, default: "" },
    email: { type: String, default: "" },
    phone: { type: String, default: "" },
    gstin: { type: String, default: "" },
    logo: {
      data: { type: Buffer, default: null },
      contentType: { type: String, default: null },
    },
  },
  { timestamps: true },
);

export const InvoiceProfile = mongoose.model(
  "InvoiceProfile",
  invoiceProfileSchema,
);
