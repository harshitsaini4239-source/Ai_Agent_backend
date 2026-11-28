import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export const getInvoiceDisplayName = (name) => {
  const displayName = String(name ?? "").trim();
  const normalizedName = displayName.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (
    !displayName ||
    normalizedName === "aiagent" ||
    normalizedName === "ecurvedigital"
  ) {
    return "Ecurve Digital";
  }
  return displayName;
};

const normalizeHeader = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const HEADER_ALIASES = {
  clientName: ["clientname", "customername", "client", "customer", "name"],
  clientAddress: [
    "clientaddress",
    "customeraddress",
    "billingaddress",
    "address",
  ],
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
  placeOfSupply: ["placeofsupply", "supplystate"],
  description: ["item", "description", "itemdescription", "product"],
  quantity: ["quantity", "qty"],
  unitPrice: ["unitprice", "price", "rate"],
  taxRate: ["tax", "taxpercent", "taxrate", "taxpercentage"],
  hsnSac: ["hsnsac", "hsn", "sac", "hsncode", "saccode"],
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
    name: getInvoiceDisplayName(company.companyName),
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
    const clientAddress = columns.clientAddress
      ? cellText(row.getCell(columns.clientAddress).value)
      : "";
    const clientEmail = columns.clientEmail
      ? cellText(row.getCell(columns.clientEmail).value).toLowerCase()
      : "";
    const placeOfSupply = columns.placeOfSupply
      ? cellText(row.getCell(columns.placeOfSupply).value)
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
      hsnSac: "",
      amount: balance,
      taxAmount: 0,
    };
    invoices.push({
      invoiceNumber,
      clientName,
      clientAddress,
      clientEmail,
      clientPhone,
      placeOfSupply,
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
    const clientAddress = cellText(get("clientAddress"));
    const placeOfSupply = cellText(get("placeOfSupply"));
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
      hsnSac: cellText(get("hsnSac")),
      amount: roundMoney(quantity * unitPrice),
      taxAmount: roundMoney(quantity * unitPrice * (taxRate / 100)),
    };

    let invoice = invoices.get(key);
    if (!invoice) {
      invoice = {
        invoiceNumber,
        clientName,
        clientAddress,
        clientEmail,
        clientPhone,
        placeOfSupply,
        issueDate,
        dueDate,
        items: [],
        company: {
          name: getInvoiceDisplayName(company.companyName),
          address: company.address || "",
          email: company.email || "",
          phone: company.phone || "",
          gstin: company.gstin || "",
        },
      };
      invoices.set(key, invoice);
    } else if (
      invoice.clientName.toLowerCase() !== clientName.toLowerCase() ||
      invoice.clientAddress !== clientAddress ||
      invoice.clientEmail !== clientEmail ||
      invoice.clientPhone !== clientPhone ||
      invoice.placeOfSupply !== placeOfSupply ||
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

const formatDate = (date) => {
  if (!date) return "-";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "-";
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${parsed.getUTCFullYear()}`;
};

const formatAmount = (value) =>
  Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const numberToWords = (value) => {
  const smallNumbers = [
    "Zero",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];
  const wholeNumberToWords = (number) => {
    if (number < 20) return smallNumbers[number];
    if (number < 100) {
      return `${tens[Math.floor(number / 10)]}${number % 10 ? `-${smallNumbers[number % 10]}` : ""}`;
    }
    if (number < 1000) {
      return `${smallNumbers[Math.floor(number / 100)]} Hundred${number % 100 ? ` ${wholeNumberToWords(number % 100)}` : ""}`;
    }
    const groups = [
      [10000000, "Crore"],
      [100000, "Lakh"],
      [1000, "Thousand"],
    ];
    for (const [divisor, label] of groups) {
      if (number >= divisor) {
        return `${wholeNumberToWords(Math.floor(number / divisor))} ${label}${number % divisor ? ` ${wholeNumberToWords(number % divisor)}` : ""}`;
      }
    }
    return "";
  };

  const paiseTotal = Math.round(Number(value || 0) * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  const rupeeWords = `${wholeNumberToWords(rupees)} Rupees`;
  return `${rupeeWords}${paise ? ` and ${wholeNumberToWords(paise)} Paise` : ""} Only`;
};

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
    const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const left = 40;
    const right = 555;
    const width = right - left;
    const company = invoice.company;
    const companyDisplayName = getInvoiceDisplayName(company.name);
    const colors = {
      ink: "#1f2937",
      muted: "#64748b",
      accent: "#1389ad",
      line: "#374151",
      pale: "#eff6f8",
    };
    const writeCompanyHeader = (showLogo) => {
      if (
        showLogo &&
        logo?.data &&
        ["image/png", "image/jpeg"].includes(logo.contentType)
      ) {
        try {
          doc.image(normalizeLogoBuffer(logo.data), left, 38, {
            fit: [118, 102],
          });
        } catch (error) {
          doc.destroy();
          reject(
            new Error(
              `The saved company logo could not be rendered: ${error.message}`,
            ),
          );
          return false;
        }
      }

      const companyX = 337;
      const companyWidth = right - companyX;
      doc.fillColor(colors.ink).font("Helvetica-Bold").fontSize(11);
      doc.text(companyDisplayName, companyX, 40, { width: companyWidth });
      doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
      let companyY = 58;
      for (const detail of [
        company.address,
        company.email,
        company.phone ? `PH-${company.phone}` : "",
        company.gstin ? `GSTIN: ${company.gstin}` : "",
      ].filter(Boolean)) {
        const detailHeight = doc.heightOfString(detail, {
          width: companyWidth,
          lineGap: 2,
        });
        doc.text(detail, companyX, companyY, {
          width: companyWidth,
          lineGap: 2,
        });
        companyY += detailHeight + 3;
      }
      return companyY;
    };

    const sellerBottom = writeCompanyHeader(true);
    if (sellerBottom === false) return;

    doc.font("Helvetica-Bold").fontSize(9).fillColor(colors.accent);
    const billToY = Math.max(142, sellerBottom + 30);
    doc.text("BILL TO", 337, billToY);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(colors.ink);
    doc.text(invoice.clientName, 337, billToY + 17, { width: right - 337 });
    doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
    const clientDetails = [
      invoice.clientAddress,
      invoice.clientEmail,
      invoice.clientPhone,
      invoice.placeOfSupply
        ? `Place of Supply: ${invoice.placeOfSupply}`
        : "",
    ].filter(Boolean);
    let clientBottom = billToY + 35;
    if (clientDetails.length) {
      const clientDetailsText = clientDetails.join("\n");
      const clientDetailsY = billToY + 35;
      clientBottom =
        clientDetailsY +
        doc.heightOfString(clientDetailsText, {
          width: right - 337,
          lineGap: 2,
        });
      doc.text(clientDetailsText, 337, clientDetailsY, {
        width: right - 337,
        lineGap: 2,
      });
    }

    const invoiceTitleY = Math.max(310, clientBottom + 75);
    doc.font("Helvetica-Bold").fontSize(22).fillColor(colors.accent);
    doc.text(`Invoice ${invoice.invoiceNumber}`, left, invoiceTitleY, {
      width: width,
    });

    const detailsY = invoiceTitleY + 52;
    const details = [
      { label: "Date", value: formatDate(invoice.issueDate), x: left },
      {
        label: "Due Date",
        value: formatDate(invoice.dueDate || invoice.issueDate),
        x: 205,
      },
    ];
    for (const detail of details) {
      doc.font("Helvetica-Bold").fontSize(9).fillColor(colors.ink);
      doc.text(detail.label, detail.x, detailsY, { width: 145 });
      doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
      doc.text(detail.value, detail.x, detailsY + 15, { width: 145 });
    }

    const columns = {
      description: left + 6,
      hsnSac: 213,
      quantity: 294,
      unitPrice: 378,
      amount: 480,
    };
    const drawTableHeader = (y) => {
      doc
        .moveTo(left, y)
        .lineTo(right, y)
        .lineWidth(1.5)
        .stroke(colors.line);
      doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.ink);
      doc.text("DESCRIPTION", columns.description, y + 9, { width: 162 });
      doc.text("HSN/SAC", columns.hsnSac, y + 9, { width: 70 });
      doc.text("QUANTITY", columns.quantity, y + 9, {
        width: 70,
        align: "right",
      });
      doc.text("UNIT PRICE", columns.unitPrice, y + 9, {
        width: 82,
        align: "right",
      });
      doc.text("AMOUNT", columns.amount, y + 9, {
        width: 75,
        align: "right",
      });
      doc
        .moveTo(left, y + 31)
        .lineTo(right, y + 31)
        .lineWidth(0.8)
        .stroke(colors.line);
    };

    const tableTop = detailsY + 58;
    const itemRows = invoice.items.map((item) => {
      const description = String(item.description || "");
      const descriptionHeight = doc
        .font("Helvetica")
        .fontSize(9)
        .heightOfString(description, { width: 160 });
      return {
        item,
        description,
        rowHeight: Math.max(31, descriptionHeight + 12),
      };
    });
    const startContinuationPage = (withTable) => {
      doc.addPage();
      const continuationSellerBottom = writeCompanyHeader(false);
      if (continuationSellerBottom === false) return null;
      const continuationTitleY = Math.max(164, continuationSellerBottom + 18);
      doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.accent);
      doc.text(`Invoice ${invoice.invoiceNumber} - Continued`, left, continuationTitleY);
      if (!withTable) return Math.max(205, continuationTitleY + 40);
      const continuationTableTop = continuationTitleY + 32;
      drawTableHeader(continuationTableTop);
      return continuationTableTop + 31;
    };

    let activeTableTop = tableTop;
    if (
      itemRows.length &&
      activeTableTop + 31 + itemRows[0].rowHeight > 675
    ) {
      const continuationRowY = startContinuationPage(true);
      if (continuationRowY === null) return;
      activeTableTop = continuationRowY - 31;
    } else {
      drawTableHeader(activeTableTop);
    }

    let y = activeTableTop + 31;
    let rowIndex = 0;
    for (const { item, description, rowHeight } of itemRows) {
      if (y + rowHeight > 675) {
        const continuationRowY = startContinuationPage(true);
        if (continuationRowY === null) return;
        y = continuationRowY;
      }
      if (rowIndex % 2 === 0) {
        doc.rect(left, y, width, rowHeight).fill(colors.pale);
      }
      doc.fillColor(colors.ink).font("Helvetica").fontSize(9);
      doc.text(description, columns.description, y + 7, { width: 160 });
      doc.text(item.hsnSac || "-", columns.hsnSac, y + 7, { width: 70 });
      doc.text(Number(item.quantity).toLocaleString("en-IN"), columns.quantity, y + 7, {
        width: 70,
        align: "right",
      });
      doc.text(`INR ${formatAmount(item.unitPrice)}`, columns.unitPrice, y + 7, {
        width: 82,
        align: "right",
      });
      doc.text(`INR ${formatAmount(item.amount)}`, columns.amount, y + 7, {
        width: 75,
        align: "right",
      });
      y += rowHeight;
      doc
        .moveTo(left, y)
        .lineTo(right, y)
        .lineWidth(0.5)
        .stroke("#cbd5e1");
      rowIndex += 1;
    }

    y += 18;
    const amountWords = numberToWords(invoice.total);
    const amountWordsHeight = doc
      .font("Helvetica")
      .fontSize(9)
      .heightOfString(amountWords, { width });
    const totalsBlockHeight =
      (invoice.taxTotal > 0 ? 39 : 8) + 38 + 52 + amountWordsHeight;
    if (y + totalsBlockHeight > 755) {
      const continuationRowY = startContinuationPage(false);
      if (continuationRowY === null) return;
      y = continuationRowY;
    }
    if (invoice.taxTotal > 0) {
      doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
      doc.text(`Subtotal: INR ${formatAmount(invoice.subtotal)}`, 350, y, {
        width: right - 350,
        align: "right",
      });
      doc.text(`Tax: INR ${formatAmount(invoice.taxTotal)}`, 350, y + 17, {
        width: right - 350,
        align: "right",
      });
    }
    const totalY = y + (invoice.taxTotal > 0 ? 39 : 8);
    doc.font("Helvetica-Bold").fontSize(12).fillColor(colors.ink);
    doc.text(`Total: INR ${formatAmount(invoice.total)}`, 350, totalY, {
      width: right - 350,
      align: "right",
    });
    const wordsY = totalY + 38;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.ink);
    doc.text("PAYMENT COMMUNICATION", left, wordsY, { width: 220 });
    doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
    doc.text(invoice.invoiceNumber, left, wordsY + 14, { width: 220 });
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.ink);
    doc.text("TOTAL AMOUNT IN WORDS", left, wordsY + 38, { width: 220 });
    doc.font("Helvetica").fontSize(9).fillColor(colors.muted);
    doc.text(amountWords, left, wordsY + 52, {
      width: width,
      lineGap: 2,
    });

    doc.addPage();
    const summarySellerBottom = writeCompanyHeader(true);
    if (summarySellerBottom === false) return;
    const signatureY = Math.max(189, summarySellerBottom + 40);
    doc
      .moveTo(398, signatureY)
      .lineTo(right, signatureY)
      .lineWidth(0.8)
      .stroke(colors.line);
    doc.font("Helvetica").fontSize(8).fillColor(colors.muted);
    doc.text("Authorized Signatory", 398, signatureY + 6, {
      width: right - 398,
      align: "right",
    });

    doc.font("Helvetica-Bold").fontSize(15).fillColor(colors.ink);
    const summaryTitleY = Math.max(270, signatureY + 81);
    doc.text("HSN Summary", left, summaryTitleY);
    const summaryTop = summaryTitleY + 35;
    doc
      .moveTo(left, summaryTop)
      .lineTo(right, summaryTop)
      .lineWidth(1.5)
      .stroke(colors.line);
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.ink);
    doc.text("HSN/SAC", left + 6, summaryTop + 9, { width: 110 });
    doc.text("QUANTITY", 188, summaryTop + 9, { width: 90, align: "right" });
    doc.text("RATE %", 315, summaryTop + 9, { width: 70, align: "right" });
    doc.text("TAXABLE VALUE", 409, summaryTop + 9, {
      width: 140,
      align: "right",
    });
    const summaryRows = new Map();
    for (const item of invoice.items) {
      const hsnSac = item.hsnSac || "-";
      const taxRate = Number(item.taxRate || 0);
      const key = `${hsnSac}|${taxRate}`;
      const row = summaryRows.get(key) || {
        hsnSac,
        taxRate,
        quantity: 0,
        taxableValue: 0,
      };
      row.quantity += Number(item.quantity || 0);
      row.taxableValue += Number(item.amount || 0);
      summaryRows.set(key, row);
    }
    let summaryY = summaryTop + 32;
    doc.font("Helvetica").fontSize(9).fillColor(colors.ink);
    for (const row of summaryRows.values()) {
      doc.text(row.hsnSac, left + 6, summaryY + 8, { width: 110 });
      doc.text(row.quantity.toLocaleString("en-IN"), 188, summaryY + 8, {
        width: 90,
        align: "right",
      });
      doc.text(`${row.taxRate}%`, 315, summaryY + 8, {
        width: 70,
        align: "right",
      });
      doc.text(`INR ${formatAmount(row.taxableValue)}`, 409, summaryY + 8, {
        width: 140,
        align: "right",
      });
      summaryY += 30;
    }
    doc
      .moveTo(left, summaryY)
      .lineTo(right, summaryY)
      .lineWidth(0.8)
      .stroke(colors.line);

    const pageRange = doc.bufferedPageRange();
    for (
      let pageIndex = pageRange.start;
      pageIndex < pageRange.start + pageRange.count;
      pageIndex += 1
    ) {
      doc.switchToPage(pageIndex);
      doc
        .moveTo(left, 772)
        .lineTo(right, 772)
        .lineWidth(0.5)
        .stroke("#cbd5e1");
      doc.font("Helvetica").fontSize(8).fillColor(colors.muted);
      const footer = [
        company.email,
        company.phone ? `PH-${company.phone}` : "",
      ]
        .filter(Boolean)
        .join("   ");
      doc.text(footer, left, 780, { width: 400 });
      doc.text(`Page ${pageIndex + 1} / ${pageRange.count}`, 460, 780, {
        width: right - 460,
        align: "right",
      });
    }
    doc.end();
  });
