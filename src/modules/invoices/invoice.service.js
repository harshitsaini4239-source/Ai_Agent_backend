import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

const normalizeHeader = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const HEADER_ALIASES = {
  clientName: ["clientname", "customername", "client", "customer", "name"],
  clientEmail: ["email", "emailaddress", "clientemail", "customeremail"],
  clientPhone: [
    "phone",
    "mobile",
    "mobilenumber",
    "clientphone",
    "customerphone",
  ],
  invoiceNumber: ["invoicenumber", "invoiceno", "invoice"],
  issueDate: ["date", "invoicedate", "issuedate"],
  dueDate: ["duedate", "paymentduedate"],
  description: ["item", "description", "itemdescription", "product"],
  quantity: ["quantity", "qty"],
  unitPrice: ["unitprice", "price", "rate"],
  taxRate: ["tax", "taxpercent", "taxrate", "taxpercentage"],
};

const MONTHS = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const excelDate = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
    if (!Number.isNaN(date.getTime())) return date;
  }
  if (typeof value === "string" && value.trim()) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
};

const cellText = (value) => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && !(value instanceof Date)) {
    if ("text" in value) return String(value.text).trim();
    if ("result" in value) return String(value.result ?? "").trim();
    return "";
  }
  return String(value).trim();
};

const numericCell = (value, label, rowNumber, { minimum = 0 } = {}) => {
  const parsed = Number(
    typeof value === "string" ? value.replace(/,/g, "").trim() : value,
  );
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new Error(
      `Row ${rowNumber}: ${label} must be a number greater than or equal to ${minimum}.`,
    );
  }
  return parsed;
};

const parseBalanceCell = (value) => {
  const raw = cellText(value).replace(/[\s,₹]/g, "");
  if (!raw) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return roundMoney(amount);
};

const getMonthlyBalanceColumns = (headers) =>
  [...headers.entries()]
    .map(([column, header]) => {
      const match = header.match(/^totalbalance([a-z]+)(\d{4})$/);
      if (!match || !(match[1] in MONTHS)) return null;
      const year = Number(match[2]);
      return {
        column,
        year,
        month: MONTHS[match[1]],
        label: `${match[1].slice(0, 1).toUpperCase()}${match[1].slice(1)}-${year}`,
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.year - right.year || left.month - right.month);

const parseMonthlyBalanceRows = (worksheet, columns, monthColumns, company) => {
  const companySnapshot = {
    name: company.companyName,
    address: company.address || "",
    email: company.email || "",
    phone: company.phone || "",
    gstin: company.gstin || "",
  };
  const today = new Date();
  const issueDate = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const invoices = [];
  const invoiceNumbers = new Set();
  const clientMonths = new Set();
  let skippedRows = 0;
  const skippedRowDetails = [];
  const skipRow = (rowNumber, reason) => {
    skippedRows += 1;
    if (skippedRowDetails.length < 100) {
      skippedRowDetails.push({ row: rowNumber, reason });
    }
  };

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const hasData = row.values.slice(1).some((value) => cellText(value) !== "");
    if (!hasData) return;

    const clientPhone = cellText(row.getCell(columns.clientPhone).value);
    const phoneDigits = clientPhone.replace(/\D/g, "");
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      skipRow(rowNumber, "Missing or invalid mobile number");
      return;
    }

    const clientName =
      cellText(row.getCell(columns.clientName).value) || clientPhone;
    const clientEmail = columns.clientEmail
      ? cellText(row.getCell(columns.clientEmail).value).toLowerCase()
      : "";

    const latestBalance = [...monthColumns]
      .reverse()
      .map((month) => ({
        ...month,
        value: row.getCell(month.column).value,
      }))
      .find((month) => cellText(month.value) !== "");
    if (!latestBalance) {
      skipRow(rowNumber, "No monthly balance value");
      return;
    }

    const balance = parseBalanceCell(latestBalance.value);
    if (balance === null) {
      skipRow(rowNumber, "Latest monthly balance is not a valid non-negative amount");
      return;
    }
    const monthKey = `${latestBalance.year}-${String(latestBalance.month + 1).padStart(2, "0")}`;
    const clientKey = `${clientName.toLowerCase()}|${phoneDigits}|${monthKey}`;
    if (clientMonths.has(clientKey)) {
      throw new Error(
        `Row ${rowNumber}: duplicate client and month (${clientName}, ${latestBalance.label}).`,
      );
    }
    clientMonths.add(clientKey);

    const hash = createHash("sha256")
      .update(`${clientKey}|${clientEmail}`)
      .digest("hex")
      .slice(0, 8)
      .toUpperCase();
    const invoiceNumber = `INV-${monthKey.replace("-", "")}-${hash}`;
    if (invoiceNumbers.has(invoiceNumber)) {
      throw new Error(`Row ${rowNumber}: generated a duplicate invoice number.`);
    }
    invoiceNumbers.add(invoiceNumber);

    const item = {
      description: `Outstanding balance - ${latestBalance.label}`,
      quantity: 1,
      unitPrice: balance,
      taxRate: 0,
      amount: balance,
      taxAmount: 0,
    };
    invoices.push({
      invoiceNumber,
      clientName,
      clientEmail,
      clientPhone,
      billingMonth: new Date(Date.UTC(latestBalance.year, latestBalance.month, 1)),
      issueDate,
      dueDate: null,
      items: [item],
      subtotal: balance,
      taxTotal: 0,
      total: balance,
      company: companySnapshot,
    });
  });

  return { invoices, skippedRows, skippedRowDetails };
};

export const parseInvoiceWorkbook = async (buffer, company) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new Error("The Excel workbook has no worksheets.");
  if (worksheet.rowCount > 5001) {
    throw new Error("The Excel sheet cannot contain more than 5,000 invoice item rows.");
  }

  const headerRow = worksheet.getRow(1);
  const headers = new Map();
  headerRow.eachCell((cell, columnNumber) => {
    const header = normalizeHeader(cell.value);
    if (header) headers.set(columnNumber, header);
  });

  const columns = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const match = [...headers.entries()].find(([, header]) =>
      aliases.includes(header),
    );
    if (match) columns[field] = match[0];
  }
  const monthColumns = getMonthlyBalanceColumns(headers);
  if (
    monthColumns.length &&
    columns.clientName &&
    columns.clientPhone &&
    !columns.invoiceNumber &&
    !columns.description
  ) {
    const result = parseMonthlyBalanceRows(
      worksheet,
      columns,
      monthColumns,
      company,
    );
    return result;
  }

  const required = [
    "clientName",
    "invoiceNumber",
    "issueDate",
    "description",
    "quantity",
    "unitPrice",
  ];
  const missing = required.filter((field) => !columns[field]);
  if (missing.length) {
    throw new Error(
      `Missing required Excel columns: ${missing.join(", ")}.`,
    );
  }

  const invoices = new Map();
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (field) =>
      columns[field] ? row.getCell(columns[field]).value : "";
    const hasData = row.values
      .slice(1)
      .some((value) => cellText(value) !== "");
    if (!hasData) return;

    const invoiceNumber = cellText(get("invoiceNumber"));
    const clientName = cellText(get("clientName"));
    const description = cellText(get("description"));
    const issueDate = excelDate(get("issueDate"));
    if (!invoiceNumber || !clientName || !description || !issueDate) {
      throw new Error(
        `Row ${rowNumber}: invoice number, client name, item, and valid invoice date are required.`,
      );
    }

    const quantity = numericCell(get("quantity"), "Quantity", rowNumber, {
      minimum: Number.EPSILON,
    });
    const unitPrice = numericCell(get("unitPrice"), "Unit Price", rowNumber);
    const rawTaxRate = get("taxRate");
    const taxRate =
      rawTaxRate === "" || rawTaxRate === null || rawTaxRate === undefined
        ? 0
        : numericCell(rawTaxRate, "Tax %", rowNumber);
    if (taxRate > 100) {
      throw new Error(`Row ${rowNumber}: Tax % cannot be greater than 100.`);
    }

    const clientEmail = cellText(get("clientEmail")).toLowerCase();
    const clientPhone = cellText(get("clientPhone"));
    const dueDateValue = get("dueDate");
    const dueDate = cellText(dueDateValue) ? excelDate(dueDateValue) : null;
    if (cellText(dueDateValue) && !dueDate) {
      throw new Error(`Row ${rowNumber}: Due Date is invalid.`);
    }
    const key = invoiceNumber.toLowerCase();
    const item = {
      description,
      quantity,
      unitPrice: roundMoney(unitPrice),
      taxRate,
      amount: roundMoney(quantity * unitPrice),
      taxAmount: roundMoney(quantity * unitPrice * (taxRate / 100)),
    };

    let invoice = invoices.get(key);
    if (!invoice) {
      invoice = {
        invoiceNumber,
        clientName,
        clientEmail,
        clientPhone,
        issueDate,
        dueDate,
        items: [],
        company: {
          name: company.companyName,
          address: company.address || "",
          email: company.email || "",
          phone: company.phone || "",
          gstin: company.gstin || "",
        },
      };
      invoices.set(key, invoice);
    } else if (
      invoice.clientName.toLowerCase() !== clientName.toLowerCase() ||
      invoice.clientEmail !== clientEmail ||
      invoice.clientPhone !== clientPhone ||
      invoice.issueDate.getTime() !== issueDate.getTime()
    ) {
      throw new Error(
        `Row ${rowNumber}: invoice ${invoiceNumber} has inconsistent client details or invoice date.`,
      );
    }
    invoice.items.push(item);
  });

  if (invoices.size === 0) throw new Error("The Excel sheet contains no invoice rows.");

  return {
    invoices: [...invoices.values()].map((invoice) => {
      const subtotal = roundMoney(
        invoice.items.reduce((sum, item) => sum + item.amount, 0),
      );
      const taxTotal = roundMoney(
        invoice.items.reduce((sum, item) => sum + item.taxAmount, 0),
      );
      return {
        ...invoice,
        subtotal,
        taxTotal,
        total: roundMoney(subtotal + taxTotal),
      };
    }),
    skippedRows: 0,
    skippedRowDetails: [],
  };
};

const formatDate = (date) =>
  date ? new Date(date).toISOString().slice(0, 10) : "-";

const normalizeLogoBuffer = (data) => {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data?._bsontype === "Binary" && data.buffer instanceof Uint8Array) {
    const length = Number.isInteger(data.position)
      ? data.position
      : data.buffer.length;
    return Buffer.from(data.buffer.subarray(0, length));
  }
  throw new Error("Stored company logo data is not a supported binary image");
};

export const generateInvoicePdf = (invoice, logo = null) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const left = 48;
    const right = 547;
    const company = invoice.company;
    if (logo?.data && ["image/png", "image/jpeg"].includes(logo.contentType)) {
      try {
        doc.image(normalizeLogoBuffer(logo.data), left, 42, { fit: [95, 55] });
      } catch (error) {
        doc.destroy();
        reject(
          new Error(
            `The saved company logo could not be rendered: ${error.message}`,
          ),
        );
        return;
      }
    }

    doc.font("Helvetica-Bold").fontSize(21).text(company.name, left, 110);
    doc.font("Helvetica").fontSize(9).fillColor("#475569");
    if (company.address) doc.text(company.address, left, 139, { width: 250 });
    if (company.email) doc.text(company.email, left, doc.y + 3);
    if (company.phone) doc.text(company.phone, left, doc.y + 3);
    if (company.gstin) doc.text(`GSTIN: ${company.gstin}`, left, doc.y + 3);

    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(25);
    doc.text("INVOICE", 375, 47, { width: 170, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor("#334155");
    doc.text(`Invoice #: ${invoice.invoiceNumber}`, 340, 82, {
      width: 205,
      align: "right",
    });
    doc.text(`Date: ${formatDate(invoice.issueDate)}`, 340, 99, {
      width: 205,
      align: "right",
    });
    doc.text(`Due: ${formatDate(invoice.dueDate)}`, 340, 116, {
      width: 205,
      align: "right",
    });

    const startY = Math.max(doc.y + 34, 190);
    doc.roundedRect(left, startY, right - left, 68, 6).fill("#f1f5f9");
    doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(9);
    doc.text("BILL TO", left + 14, startY + 12);
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12);
    doc.text(invoice.clientName, left + 14, startY + 29);
    doc.font("Helvetica").fontSize(9).fillColor("#475569");
    const billToDetails = [
      invoice.clientEmail,
      invoice.clientPhone,
    ].filter(Boolean);
    if (billToDetails.length) {
      doc.text(billToDetails.join(" | "), left + 14, startY + 48, {
        width: right - left - 28,
      });
    }

    const tableTop = startY + 91;
    const columns = {
      description: left + 8,
      quantity: 340,
      unitPrice: 388,
      tax: 452,
      amount: 500,
    };
    const drawTableHeader = (y) => {
      doc.rect(left, y, right - left, 25).fill("#0f172a");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8);
      doc.text("ITEM", columns.description, y + 8, { width: 265 });
      doc.text("QTY", columns.quantity, y + 8, { width: 40, align: "right" });
      doc.text("PRICE", columns.unitPrice, y + 8, { width: 55, align: "right" });
      doc.text("TAX", columns.tax, y + 8, { width: 40, align: "right" });
      doc.text("AMOUNT", columns.amount, y + 8, { width: 42, align: "right" });
    };
    drawTableHeader(tableTop);

    let y = tableTop + 25;
    invoice.items.forEach((item, index) => {
      const descriptionHeight = doc
        .font("Helvetica")
        .fontSize(9)
        .heightOfString(item.description, { width: 250 });
      const rowHeight = Math.max(28, descriptionHeight + 14);
      if (y + rowHeight > 700) {
        doc.addPage();
        drawTableHeader(48);
        y = 73;
      }
      if (index % 2 === 0) {
        doc.rect(left, y, right - left, rowHeight).fill("#f8fafc");
      }
      doc.fillColor("#1e293b").font("Helvetica").fontSize(9);
      doc.text(item.description, columns.description, y + 8, { width: 250 });
      doc.text(String(item.quantity), columns.quantity, y + 8, {
        width: 40,
        align: "right",
      });
      doc.text(item.unitPrice.toFixed(2), columns.unitPrice, y + 8, {
        width: 55,
        align: "right",
      });
      doc.text(`${item.taxRate}%`, columns.tax, y + 8, {
        width: 40,
        align: "right",
      });
      doc.text(item.amount.toFixed(2), columns.amount, y + 8, {
        width: 42,
        align: "right",
      });
      y += rowHeight;
    });

    y += 18;
    if (y > 690) {
      doc.addPage();
      y = 55;
    }
    doc.font("Helvetica").fontSize(10).fillColor("#334155");
    doc.text(`Subtotal: INR ${invoice.subtotal.toFixed(2)}`, 345, y, {
      width: 200,
      align: "right",
    });
    doc.text(`Tax: INR ${invoice.taxTotal.toFixed(2)}`, 345, y + 19, {
      width: 200,
      align: "right",
    });
    doc.font("Helvetica-Bold").fontSize(13).fillColor("#0f172a");
    doc.text(`Total: INR ${invoice.total.toFixed(2)}`, 345, y + 42, {
      width: 200,
      align: "right",
    });
    doc.end();
  });
