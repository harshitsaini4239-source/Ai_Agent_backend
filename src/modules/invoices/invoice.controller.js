import nodemailer from "nodemailer";
import { ENV } from "../../config/env.js";
import { Invoice } from "./invoice.model.js";
import { InvoiceProfile } from "./invoiceProfile.model.js";
import {
  generateInvoicePdf,
  parseInvoiceWorkbook,
} from "./invoice.service.js";
import {
  getWhatsAppTemplates,
  sendWhatsAppMessage,
  uploadWhatsAppDocument,
} from "../outreach/outreach.service.js";
import { WhatsappLog } from "../outreach/whatsappLog.model.js";

const invoiceResponse = (invoice) => ({
  id: invoice._id,
  invoiceNumber: invoice.invoiceNumber,
  clientName: invoice.clientName,
  company: invoice.company,
  clientEmail: invoice.clientEmail,
  clientPhone: invoice.clientPhone,
  issueDate: invoice.issueDate,
  dueDate: invoice.dueDate,
  items: invoice.items,
  subtotal: invoice.subtotal,
  taxTotal: invoice.taxTotal,
  total: invoice.total,
  emailStatus: invoice.emailStatus,
  emailSentAt: invoice.emailSentAt,
  emailError: invoice.emailError,
  whatsappStatus: invoice.whatsappStatus,
  whatsappSentAt: invoice.whatsappSentAt,
  whatsappError: invoice.whatsappError,
  whatsappMessageId: invoice.whatsappMessageId,
  createdAt: invoice.createdAt,
});

const getOwnedInvoice = (userId, invoiceId) =>
  Invoice.findOne({ _id: invoiceId, userId });

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });

const invoiceFilename = (invoiceNumber) =>
  `invoice-${invoiceNumber.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;

const saveWhatsAppInvoiceLog = async (invoice, status, messageId = null, error = null) => {
  try {
    await WhatsappLog.create({
      phone: invoice.clientPhone.replace(/\D/g, ""),
      name: invoice.clientName,
      category: "Invoice",
      message: `Invoice ${invoice.invoiceNumber}`,
      messageType: "template",
      messageId,
      templateName: invoice.whatsappTemplateName,
      direction: "outbound",
      status,
      error,
    });
  } catch (logError) {
    console.error("Invoice WhatsApp log save failed:", logError.message);
  }
};

export const getInvoiceProfile = async (req, res) => {
  try {
    const profile = await InvoiceProfile.findOne({ userId: req.user._id })
      .select("-logo.data")
      .lean();
    return res.status(200).json({
      success: true,
      data: profile
        ? {
            companyName: profile.companyName,
            address: profile.address,
            email: profile.email,
            phone: profile.phone,
            gstin: profile.gstin,
            logoUploaded: Boolean(profile.logo?.contentType),
          }
        : null,
    });
  } catch (error) {
    console.error("Invoice profile lookup failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice profile lookup failed" });
  }
};

export const saveInvoiceProfile = async (req, res) => {
  const { companyName, address = "", email = "", phone = "", gstin = "" } =
    req.body || {};
  if (
    typeof companyName !== "string" ||
    !companyName.trim() ||
    [address, email, phone, gstin].some((value) => typeof value !== "string")
  ) {
    return res.status(400).json({
      success: false,
      message: "companyName is required; address, email, phone, and gstin must be strings",
    });
  }

  try {
    const profile = await InvoiceProfile.findOneAndUpdate(
      { userId: req.user._id },
      {
        $set: {
          companyName: companyName.trim(),
          address: address.trim(),
          email: email.trim(),
          phone: phone.trim(),
          gstin: gstin.trim(),
        },
        $setOnInsert: { userId: req.user._id },
      },
      { new: true, upsert: true, runValidators: true },
    )
      .select("-logo.data")
      .lean();
    return res.status(200).json({
      success: true,
      data: {
        companyName: profile.companyName,
        address: profile.address,
        email: profile.email,
        phone: profile.phone,
        gstin: profile.gstin,
        logoUploaded: Boolean(profile.logo?.contentType),
      },
    });
  } catch (error) {
    console.error("Invoice profile save failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice profile save failed" });
  }
};

export const uploadInvoiceLogo = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "A PNG or JPEG logo file is required" });
  }
  const isPng =
    req.file.mimetype === "image/png" &&
    req.file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg =
    req.file.mimetype === "image/jpeg" &&
    req.file.buffer[0] === 0xff &&
    req.file.buffer[1] === 0xd8 &&
    req.file.buffer[2] === 0xff;
  if (!isPng && !isJpeg) {
    return res.status(400).json({
      success: false,
      message: "Logo must be a valid PNG or JPEG image",
    });
  }

  try {
    const profile = await InvoiceProfile.findOneAndUpdate(
      { userId: req.user._id },
      {
        $set: {
          "logo.data": req.file.buffer,
          "logo.contentType": req.file.mimetype,
        },
      },
      { new: true, runValidators: true },
    );
    if (!profile) {
      return res.status(409).json({
        success: false,
        message: "Save the company invoice profile before uploading a logo",
      });
    }
    return res.status(200).json({ success: true, message: "Invoice logo uploaded" });
  } catch (error) {
    console.error("Invoice logo upload failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice logo upload failed" });
  }
};

export const importInvoices = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "An .xlsx workbook is required" });
  }
  if (!req.file.originalname.toLowerCase().endsWith(".xlsx")) {
    return res.status(400).json({ success: false, message: "Only .xlsx files are supported" });
  }

  try {
    const profile = await InvoiceProfile.findOne({ userId: req.user._id }).lean();
    if (!profile) {
      return res.status(409).json({
        success: false,
        message: "Configure the company invoice profile before importing invoices",
      });
    }

    const parsedInvoices = await parseInvoiceWorkbook(req.file.buffer, profile);
    const invoiceNumbers = parsedInvoices.map((invoice) => invoice.invoiceNumber);
    const existing = await Invoice.find({
      userId: req.user._id,
      invoiceNumberKey: {
        $in: invoiceNumbers.map((invoiceNumber) => invoiceNumber.toLowerCase()),
      },
    })
      .select("invoiceNumber")
      .lean();
    if (existing.length) {
      return res.status(409).json({
        success: false,
        message: `Invoice number already exists: ${existing.map((invoice) => invoice.invoiceNumber).join(", ")}`,
      });
    }

    const created = await Invoice.insertMany(
      parsedInvoices.map((invoice) => ({
        ...invoice,
        invoiceNumberKey: invoice.invoiceNumber.toLowerCase(),
        userId: req.user._id,
      })),
    );
    return res.status(201).json({
      success: true,
      count: created.length,
      data: created.map(invoiceResponse),
    });
  } catch (error) {
    const duplicateInvoice = error.code === 11000;
    if (!duplicateInvoice) console.error("Invoice import failed:", error.message);
    return res.status(duplicateInvoice ? 409 : 400).json({
      success: false,
      message: duplicateInvoice
        ? "One or more invoice numbers already exist"
        : error.message,
    });
  }
};

export const listInvoices = async (req, res) => {
  const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
  const filter = { userId: req.user._id };
  if (typeof req.query.search === "string" && req.query.search.trim()) {
    const escapedSearch = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { invoiceNumber: { $regex: escapedSearch, $options: "i" } },
      { clientName: { $regex: escapedSearch, $options: "i" } },
    ];
  }

  try {
    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .sort({ issueDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(filter),
    ]);
    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      data: invoices.map(invoiceResponse),
    });
  } catch (error) {
    console.error("Invoice list failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice list failed" });
  }
};

export const getInvoice = async (req, res) => {
  try {
    const invoice = await getOwnedInvoice(req.user._id, req.params.invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    return res.status(200).json({ success: true, data: invoiceResponse(invoice) });
  } catch (error) {
    console.error("Invoice lookup failed:", error.message);
    return res.status(400).json({ success: false, message: "Invalid invoice ID" });
  }
};

export const downloadInvoicePdf = async (req, res) => {
  try {
    const invoice = await getOwnedInvoice(req.user._id, req.params.invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    const profile = await InvoiceProfile.findOne({ userId: req.user._id })
      .select("logo")
      .lean();
    const pdf = await generateInvoicePdf(invoice, profile?.logo);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="${invoiceFilename(invoice.invoiceNumber)}"`);
    return res.status(200).send(pdf);
  } catch (error) {
    console.error("Invoice PDF generation failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice PDF generation failed" });
  }
};

export const emailInvoice = async (req, res) => {
  try {
    const invoice = await getOwnedInvoice(req.user._id, req.params.invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    if (!invoice.clientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invoice.clientEmail)) {
      return res.status(400).json({ success: false, message: "This invoice has no valid client email address" });
    }
    if (!ENV.SMTP.USER || !ENV.SMTP.PASS) {
      return res.status(503).json({ success: false, message: "SMTP_USER and SMTP_PASS must be configured" });
    }

    const profile = await InvoiceProfile.findOne({ userId: req.user._id })
      .select("logo")
      .lean();
    const pdf = await generateInvoicePdf(invoice, profile?.logo);
    const transporter = nodemailer.createTransport({
      host: ENV.SMTP.HOST,
      port: Number(ENV.SMTP.PORT),
      secure: Number(ENV.SMTP.PORT) === 465,
      auth: { user: ENV.SMTP.USER, pass: ENV.SMTP.PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });
    const companyName = escapeHtml(invoice.company.name);
    const invoiceNo = escapeHtml(invoice.invoiceNumber);
    const clientName = escapeHtml(invoice.clientName);
    try {
      await transporter.sendMail({
        from: `"${invoice.company.name}" <${ENV.SMTP.FROM_EMAIL || ENV.SMTP.USER}>`,
        to: invoice.clientEmail,
        subject: `Invoice ${invoice.invoiceNumber} from ${invoice.company.name}`,
        text: `Hello ${invoice.clientName},\n\nPlease find invoice ${invoice.invoiceNumber} from ${invoice.company.name} attached.\nTotal: INR ${invoice.total.toFixed(2)}.`,
        html: `<p>Hello ${clientName},</p><p>Please find invoice <strong>${invoiceNo}</strong> from ${companyName} attached.</p><p>Total: INR ${invoice.total.toFixed(2)}.</p>`,
        attachments: [
          {
            filename: invoiceFilename(invoice.invoiceNumber),
            content: pdf,
            contentType: "application/pdf",
          },
        ],
      });
    } finally {
      transporter.close();
    }

    await Invoice.updateOne(
      { _id: invoice._id, userId: req.user._id },
      { $set: { emailStatus: "Sent", emailSentAt: new Date(), emailError: null } },
    );
    return res.status(200).json({ success: true, message: "Invoice emailed successfully" });
  } catch (error) {
    console.error("Invoice email failed:", error.message);
    await Invoice.updateOne(
      { _id: req.params.invoiceId, userId: req.user._id },
      { $set: { emailStatus: "Failed", emailError: error.message } },
    ).catch((updateError) =>
      console.error("Invoice email status update failed:", updateError.message),
    );
    return res.status(502).json({ success: false, message: "Invoice email could not be sent" });
  }
};

export const getInvoiceWhatsAppTemplates = async (req, res) => {
  try {
    const templates = await getWhatsAppTemplates();
    return res.status(200).json({
      success: true,
      data: templates.filter(
        (template) =>
          template.status === "APPROVED" &&
          template.components?.some(
            (component) =>
              component.type === "HEADER" && component.format === "DOCUMENT",
          ),
      ),
    });
  } catch (error) {
    console.error("Invoice WhatsApp template lookup failed:", error.message);
    return res.status(502).json({
      success: false,
      message: error.response?.data?.error?.message || error.message,
    });
  }
};

export const whatsappInvoice = async (req, res) => {
  const { templateName, languageCode = "en", components = [] } = req.body || {};
  if (
    typeof templateName !== "string" ||
    !templateName.trim() ||
    typeof languageCode !== "string" ||
    !languageCode.trim() ||
    !Array.isArray(components) ||
    components.some(
      (component) =>
        !component ||
        typeof component !== "object" ||
        (typeof component.type === "string" &&
          component.type.toLowerCase() === "header"),
    )
  ) {
    return res.status(400).json({
      success: false,
      message: "templateName, languageCode, and non-header template components are required",
    });
  }

  let invoice;
  try {
    invoice = await getOwnedInvoice(req.user._id, req.params.invoiceId);
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    if (!invoice.clientPhone || !invoice.clientPhone.replace(/\D/g, "")) {
      return res.status(400).json({ success: false, message: "This invoice has no valid client phone number" });
    }

    const templates = await getWhatsAppTemplates();
    const selectedTemplate = templates.find(
      (template) =>
        template.name === templateName.trim() &&
        template.language === languageCode.trim() &&
        template.status === "APPROVED" &&
        template.components?.some(
          (component) =>
            component.type === "HEADER" && component.format === "DOCUMENT",
        ),
    );
    if (!selectedTemplate) {
      return res.status(400).json({
        success: false,
        message: "Select an approved WhatsApp template with a document header",
      });
    }

    const profile = await InvoiceProfile.findOne({ userId: req.user._id })
      .select("logo")
      .lean();
    const pdf = await generateInvoicePdf(invoice, profile?.logo);
    const filename = invoiceFilename(invoice.invoiceNumber);
    const mediaId = await uploadWhatsAppDocument(pdf, filename);
    const result = await sendWhatsAppMessage(invoice.clientPhone, templateName.trim(), {
      languageCode: languageCode.trim(),
      components: [
        {
          type: "header",
          parameters: [
            { type: "document", document: { id: mediaId, filename } },
          ],
        },
        ...components,
      ],
    });
    if (!result.success) {
      throw new Error(result.error || "WhatsApp invoice send failed");
    }

    const messageId = result.data?.messages?.[0]?.id || null;
    invoice.whatsappTemplateName = templateName.trim();
    await saveWhatsAppInvoiceLog(invoice, "Success", messageId);
    await Invoice.updateOne(
      { _id: invoice._id, userId: req.user._id },
      {
        $set: {
          whatsappStatus: "Sent",
          whatsappSentAt: new Date(),
          whatsappError: null,
          whatsappMessageId: messageId,
          whatsappTemplateName: templateName.trim(),
        },
      },
    );
    return res.status(200).json({
      success: true,
      message: "Invoice sent on WhatsApp",
      messageId,
    });
  } catch (error) {
    console.error("Invoice WhatsApp send failed:", error.response?.data || error.message);
    if (invoice) {
      invoice.whatsappTemplateName = templateName.trim();
      await saveWhatsAppInvoiceLog(invoice, "Failed", null, error.message);
      await Invoice.updateOne(
        { _id: invoice._id, userId: req.user._id },
        {
          $set: {
            whatsappStatus: "Failed",
            whatsappError: error.message,
            whatsappTemplateName: templateName.trim(),
          },
        },
      ).catch((updateError) =>
        console.error("Invoice WhatsApp status update failed:", updateError.message),
      );
    }
    return res.status(502).json({
      success: false,
      message: error.response?.data?.error?.message || error.message,
    });
  }
};
