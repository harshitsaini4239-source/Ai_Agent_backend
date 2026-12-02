import nodemailer from "nodemailer";
import { ENV } from "../../config/env.js";
import { Invoice } from "./invoice.model.js";
import { InvoiceProfile } from "./invoiceProfile.model.js";
import {
  getInvoiceDisplayName,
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
  clientAddress: invoice.clientAddress,
  placeOfSupply: invoice.placeOfSupply,
  company: {
    ...invoice.company,
    name: getInvoiceDisplayName(invoice.company?.name),
  },
  clientEmail: invoice.clientEmail,
  clientPhone: invoice.clientPhone,
  billingMonth: invoice.billingMonth,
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
  whatsappDeliveryStatus: invoice.whatsappDeliveryStatus,
  whatsappDeliveryUpdatedAt: invoice.whatsappDeliveryUpdatedAt,
  whatsappDeliveryError: invoice.whatsappDeliveryError,
  pdfUrl: `/api/invoices/${invoice._id}/pdf?preview=true`,
  downloadPdfUrl: `/api/invoices/${invoice._id}/pdf`,
  delivery: invoiceDeliveryDetails(invoice, invoice._id),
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

const invoiceDeliveryDetails = (invoice, invoiceId) => {
  const downloadPdfUrl = `/api/invoices/${invoiceId}/pdf`;
  const pdf = {
    filename: invoiceFilename(invoice.invoiceNumber),
    url: downloadPdfUrl,
  };

  return {
    email: {
      status: invoice.emailStatus,
      sentAt: invoice.emailSentAt,
      recipient: invoice.clientEmail || null,
      error: invoice.emailError,
      pdf: invoice.emailStatus === "Sent" ? pdf : null,
    },
    whatsapp: {
      status: invoice.whatsappStatus,
      sentAt: invoice.whatsappSentAt,
      recipient: invoice.clientPhone || null,
      messageId: invoice.whatsappMessageId || null,
      templateName: invoice.whatsappTemplateName || null,
      deliveryStatus: invoice.whatsappDeliveryStatus || null,
      deliveryUpdatedAt: invoice.whatsappDeliveryUpdatedAt || null,
      error: invoice.whatsappError,
      pdf: invoice.whatsappStatus === "Sent" ? pdf : null,
    },
  };
};

const invoiceTemplateReviewStatuses = new Set(["PENDING", "IN_REVIEW"]);

const ensureInvoiceProfile = async (req) => {
  const requestedName =
    typeof req.body?.companyName === "string"
      ? req.body.companyName.trim()
      : "";
  const companyName =
    requestedName.slice(0, 160) ||
    req.user.name?.trim() ||
    ENV.SMTP.FROM_NAME ||
    "Company";
  try {
    return await InvoiceProfile.findOneAndUpdate(
      { userId: req.user._id },
      {
        $setOnInsert: {
          userId: req.user._id,
          companyName,
          address: "",
          email: "",
          phone: "",
          gstin: "",
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const profile = await InvoiceProfile.findOne({ userId: req.user._id });
    if (!profile) throw error;
    return profile;
  }
};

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
    const profile = await ensureInvoiceProfile(req);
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
    await ensureInvoiceProfile(req);
    await InvoiceProfile.updateOne(
      { userId: req.user._id },
      {
        $set: {
          "logo.data": req.file.buffer,
          "logo.contentType": req.file.mimetype,
        },
      },
      { runValidators: true },
    );
    return res.status(200).json({
      success: true,
      message: "Invoice logo uploaded",
      profileReady: true,
    });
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
    const profile = await ensureInvoiceProfile(req);

    const parsedWorkbook = await parseInvoiceWorkbook(req.file.buffer, profile);
    const parsedInvoices = parsedWorkbook.invoices;
    if (parsedInvoices.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No invoices were created; rows without a valid mobile number or balance were skipped.",
        count: 0,
        skippedRows: parsedWorkbook.skippedRows,
        skippedRowDetails: parsedWorkbook.skippedRowDetails,
        data: [],
      });
    }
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
      skippedRows: parsedWorkbook.skippedRows,
      skippedRowDetails: parsedWorkbook.skippedRowDetails,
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

const createChannelTotals = () => ({
  sentCount: 0,
  failedCount: 0,
  notSentCount: 0,
  sentAmount: 0,
  failedAmount: 0,
  notSentAmount: 0,
});

const createInvoiceTotals = () => ({
  invoiceCount: 0,
  totalAmount: 0,
  email: createChannelTotals(),
  whatsapp: createChannelTotals(),
});

const addInvoiceGroupTotals = (totals, group) => {
  totals.invoiceCount += group.invoiceCount;
  totals.totalAmount += group.totalAmount;
  for (const channel of ["email", "whatsapp"]) {
    const channelTotals = totals[channel];
    channelTotals.sentCount += group[`${channel}SentCount`];
    channelTotals.failedCount += group[`${channel}FailedCount`];
    channelTotals.notSentCount += group[`${channel}NotSentCount`];
    channelTotals.sentAmount += group[`${channel}SentAmount`];
    channelTotals.failedAmount += group[`${channel}FailedAmount`];
    channelTotals.notSentAmount += group[`${channel}NotSentAmount`];
  }
};

const channelTotalsFromGroup = (group, channel) => ({
  sentCount: group[`${channel}SentCount`],
  failedCount: group[`${channel}FailedCount`],
  notSentCount: group[`${channel}NotSentCount`],
  sentAmount: group[`${channel}SentAmount`],
  failedAmount: group[`${channel}FailedAmount`],
  notSentAmount: group[`${channel}NotSentAmount`],
});

export const getInvoiceDashboard = async (req, res) => {
  const currentYear = new Date().getUTCFullYear();
  const year = req.query.year === undefined ? currentYear : Number(req.query.year);
  const month =
    req.query.month === undefined ? null : Number(req.query.month);
  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 9998 ||
    (month !== null && (!Number.isInteger(month) || month < 1 || month > 12))
  ) {
    return res.status(400).json({
      success: false,
      message: "year must be a four-digit year and month must be between 1 and 12",
    });
  }

  const start = new Date(Date.UTC(year, month === null ? 0 : month - 1, 1));
  const end = new Date(
    Date.UTC(year, month === null ? 12 : month, 1),
  );
  const dateRange = { $gte: start, $lt: end };

  try {
    const groupsPromise = Invoice.aggregate([
      {
        $match: {
          userId: req.user._id,
          $or: [
            { billingMonth: dateRange },
            { billingMonth: null, issueDate: dateRange },
          ],
        },
      },
      {
        $addFields: {
          dashboardDate: { $ifNull: ["$billingMonth", "$issueDate"] },
        },
      },
      {
        $addFields: {
          dashboardMonth: {
            $dateToString: { format: "%Y-%m", date: "$dashboardDate" },
          },
        },
      },
      { $sort: { clientName: 1, issueDate: -1, _id: -1 } },
      {
        $group: {
          _id: {
            month: "$dashboardMonth",
            clientName: "$clientName",
            clientPhone: "$clientPhone",
          },
          invoiceCount: { $sum: 1 },
          totalAmount: { $sum: "$total" },
          emailSentCount: {
            $sum: { $cond: [{ $eq: ["$emailStatus", "Sent"] }, 1, 0] },
          },
          emailFailedCount: {
            $sum: { $cond: [{ $eq: ["$emailStatus", "Failed"] }, 1, 0] },
          },
          emailNotSentCount: {
            $sum: { $cond: [{ $eq: ["$emailStatus", "Not sent"] }, 1, 0] },
          },
          emailSentAmount: {
            $sum: { $cond: [{ $eq: ["$emailStatus", "Sent"] }, "$total", 0] },
          },
          emailFailedAmount: {
            $sum: { $cond: [{ $eq: ["$emailStatus", "Failed"] }, "$total", 0] },
          },
          emailNotSentAmount: {
            $sum: {
              $cond: [{ $eq: ["$emailStatus", "Not sent"] }, "$total", 0],
            },
          },
          whatsappSentCount: {
            $sum: { $cond: [{ $eq: ["$whatsappStatus", "Sent"] }, 1, 0] },
          },
          whatsappFailedCount: {
            $sum: { $cond: [{ $eq: ["$whatsappStatus", "Failed"] }, 1, 0] },
          },
          whatsappNotSentCount: {
            $sum: { $cond: [{ $eq: ["$whatsappStatus", "Not sent"] }, 1, 0] },
          },
          whatsappSentAmount: {
            $sum: { $cond: [{ $eq: ["$whatsappStatus", "Sent"] }, "$total", 0] },
          },
          whatsappFailedAmount: {
            $sum: {
              $cond: [{ $eq: ["$whatsappStatus", "Failed"] }, "$total", 0],
            },
          },
          whatsappNotSentAmount: {
            $sum: {
              $cond: [{ $eq: ["$whatsappStatus", "Not sent"] }, "$total", 0],
            },
          },
          invoices: {
            $push: {
              id: "$_id",
              invoiceNumber: "$invoiceNumber",
              clientName: "$clientName",
              clientAddress: "$clientAddress",
              clientEmail: "$clientEmail",
              clientPhone: "$clientPhone",
              total: "$total",
              issueDate: "$issueDate",
              emailStatus: "$emailStatus",
              emailSentAt: "$emailSentAt",
              emailError: "$emailError",
              whatsappStatus: "$whatsappStatus",
              whatsappDeliveryStatus: "$whatsappDeliveryStatus",
              whatsappDeliveryUpdatedAt: "$whatsappDeliveryUpdatedAt",
              whatsappSentAt: "$whatsappSentAt",
              whatsappError: "$whatsappError",
              whatsappMessageId: "$whatsappMessageId",
              whatsappTemplateName: "$whatsappTemplateName",
              whatsappDeliveryError: "$whatsappDeliveryError",
              pdfUrl: {
                $concat: [
                  "/api/invoices/",
                  { $toString: "$_id" },
                  "/pdf?preview=true",
                ],
              },
              downloadPdfUrl: {
                $concat: [
                  "/api/invoices/",
                  { $toString: "$_id" },
                  "/pdf",
                ],
              },
            },
          },
        },
      },
      { $sort: { "_id.month": -1, "_id.clientName": 1 } },
    ]);
    const whatsappSendsPromise = Invoice.find({
      userId: req.user._id,
      whatsappSentAt: dateRange,
    })
      .sort({ whatsappSentAt: -1, _id: -1 })
      .lean();
    const [groups, whatsappSends] = await Promise.all([
      groupsPromise,
      whatsappSendsPromise,
    ]);

    const summary = createInvoiceTotals();
    const months = new Map();
    const clients = new Map();
    for (const group of groups) {
      addInvoiceGroupTotals(summary, group);
      const invoices = group.invoices.map((invoice) => ({
        ...invoice,
        delivery: invoiceDeliveryDetails(invoice, invoice.id),
      }));
      let monthly = months.get(group._id.month);
      if (!monthly) {
        monthly = { month: group._id.month, ...createInvoiceTotals(), clients: [] };
        months.set(group._id.month, monthly);
      }
      addInvoiceGroupTotals(monthly, group);

      const monthClient = {
        name: group._id.clientName,
        phone: group._id.clientPhone,
        invoiceCount: group.invoiceCount,
        totalAmount: group.totalAmount,
        email: channelTotalsFromGroup(group, "email"),
        whatsapp: channelTotalsFromGroup(group, "whatsapp"),
        invoices,
      };
      monthly.clients.push(monthClient);

      const clientKey = `${group._id.clientName}|${group._id.clientPhone}`;
      let client = clients.get(clientKey);
      if (!client) {
        client = {
          name: group._id.clientName,
          phone: group._id.clientPhone,
          ...createInvoiceTotals(),
          months: [],
        };
        clients.set(clientKey, client);
      }
      addInvoiceGroupTotals(client, group);
      client.months.push({
        month: group._id.month,
        invoiceCount: group.invoiceCount,
        totalAmount: group.totalAmount,
        email: monthClient.email,
        whatsapp: monthClient.whatsapp,
        invoices,
      });
    }

    return res.status(200).json({
      success: true,
      period: { year, month },
      summary,
      months: [...months.values()],
      clients: [...clients.values()],
      whatsappSends: whatsappSends.map(invoiceResponse),
    });
  } catch (error) {
    console.error("Invoice dashboard lookup failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Invoice dashboard lookup failed",
    });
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

export const deleteInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findOneAndDelete({
      _id: req.params.invoiceId,
      userId: req.user._id,
    });
    if (!invoice) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }
    return res.status(200).json({
      success: true,
      message: "Invoice deleted successfully",
      data: { id: invoice._id, invoiceNumber: invoice.invoiceNumber },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({ success: false, message: "Invalid invoice ID" });
    }
    console.error("Invoice deletion failed:", error.message);
    return res.status(500).json({ success: false, message: "Invoice deletion failed" });
  }
};

export const deleteAllInvoices = async (req, res) => {
  try {
    const result = await Invoice.deleteMany({ userId: req.user._id });
    return res.status(200).json({
      success: true,
      message: "All invoices deleted successfully",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("Bulk invoice deletion failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Bulk invoice deletion failed",
    });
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
    const disposition =
      req.query.preview === "true" ? "inline" : "attachment";
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${invoiceFilename(invoice.invoiceNumber)}"`,
    );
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
    const companyName = getInvoiceDisplayName(invoice.company.name);
    const escapedCompanyName = escapeHtml(companyName);
    const invoiceNo = escapeHtml(invoice.invoiceNumber);
    const clientName = escapeHtml(invoice.clientName);
    try {
      await transporter.sendMail({
        from: `"${companyName}" <${ENV.SMTP.FROM_EMAIL || ENV.SMTP.USER}>`,
        to: invoice.clientEmail,
        subject: `Invoice ${invoice.invoiceNumber} from ${companyName}`,
        text: `Hello ${invoice.clientName},\n\nPlease find invoice ${invoice.invoiceNumber} from ${companyName} attached.\nTotal: INR ${invoice.total.toFixed(2)}.`,
        html: `<p>Hello ${clientName},</p><p>Please find invoice <strong>${invoiceNo}</strong> from ${escapedCompanyName} attached.</p><p>Total: INR ${invoice.total.toFixed(2)}.</p>`,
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
      {
        $set: {
          emailStatus: "Failed",
          emailSentAt: null,
          emailError: error.message,
        },
      },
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
          (template.status === "APPROVED" ||
            (template.name === "ecurve_invoice_bill" &&
              invoiceTemplateReviewStatuses.has(template.status))) &&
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
          whatsappDeliveryStatus: null,
          whatsappDeliveryUpdatedAt: null,
          whatsappDeliveryError: null,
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
            whatsappMessageId: null,
            whatsappDeliveryStatus: null,
            whatsappDeliveryUpdatedAt: null,
            whatsappDeliveryError: null,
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
