import mongoose from "mongoose";

const invoiceItemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0.001 },
    unitPrice: { type: Number, required: true, min: 0 },
    taxRate: { type: Number, required: true, min: 0, max: 100 },
    hsnSac: { type: String, default: "" },
    amount: { type: Number, required: true },
    taxAmount: { type: Number, required: true },
  },
  { _id: false },
);

const invoiceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    invoiceNumber: { type: String, required: true, trim: true },
    invoiceNumberKey: { type: String, required: true, trim: true },
    clientName: { type: String, required: true, trim: true },
    clientAddress: { type: String, default: "" },
    clientEmail: { type: String, default: "" },
    clientPhone: { type: String, default: "" },
    placeOfSupply: { type: String, default: "" },
    billingMonth: { type: Date, default: null },
    issueDate: { type: Date, required: true },
    dueDate: { type: Date, default: null },
    items: { type: [invoiceItemSchema], required: true },
    subtotal: { type: Number, required: true },
    taxTotal: { type: Number, required: true },
    total: { type: Number, required: true },
    company: {
      name: { type: String, required: true },
      address: { type: String, default: "" },
      email: { type: String, default: "" },
      phone: { type: String, default: "" },
      gstin: { type: String, default: "" },
    },
    emailStatus: { type: String, enum: ["Not sent", "Sent", "Failed"], default: "Not sent" },
    emailSentAt: { type: Date, default: null },
    emailError: { type: String, default: null },
    whatsappStatus: { type: String, enum: ["Not sent", "Sent", "Failed"], default: "Not sent" },
    whatsappSentAt: { type: Date, default: null },
    whatsappError: { type: String, default: null },
    whatsappMessageId: { type: String, default: null },
    whatsappTemplateName: { type: String, default: null },
    whatsappDeliveryStatus: { type: String, default: null },
    whatsappDeliveryUpdatedAt: { type: Date, default: null },
    whatsappDeliveryError: { type: String, default: null },
  },
  { timestamps: true },
);

invoiceSchema.index({ userId: 1, invoiceNumberKey: 1 }, { unique: true });
invoiceSchema.index({ userId: 1, billingMonth: 1 });
invoiceSchema.index({ userId: 1, issueDate: 1 });

export const Invoice = mongoose.model("Invoice", invoiceSchema);
