import { Router } from "express";
import multer from "multer";
import { protect } from "../../middlewares/auth.middleware.js";
import {
  deleteAllInvoices,
  deleteInvoice,
  downloadInvoicePdf,
  emailInvoice,
  getInvoice,
  getInvoiceDashboard,
  getInvoiceProfile,
  getInvoiceWhatsAppTemplates,
  importInvoices,
  listInvoices,
  saveInvoiceProfile,
  uploadInvoiceLogo,
  whatsappInvoice,
} from "./invoice.controller.js";

const router = Router();
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (["image/png", "image/jpeg"].includes(file.mimetype)) {
      return callback(null, true);
    }
    return callback(new Error("Logo must be a PNG or JPEG image"));
  },
});
const handleUpload = (upload) => (req, res, next) =>
  upload(req, res, (error) => {
    if (error) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({ success: false, message: error.message });
    }
    return next();
  });

router.use(protect);
router.get("/profile", getInvoiceProfile);
router.put("/profile", saveInvoiceProfile);
router.post(
  "/profile/logo",
  handleUpload(logoUpload.single("logo")),
  uploadInvoiceLogo,
);
router.post("/import", handleUpload(excelUpload.single("file")), importInvoices);
router.get("/whatsapp/templates", getInvoiceWhatsAppTemplates);
router.get("/dashboard", getInvoiceDashboard);
router.get("/", listInvoices);
router.delete("/bulk", deleteAllInvoices);
router.get("/:invoiceId/pdf", downloadInvoicePdf);
router.get("/:invoiceId", getInvoice);
router.delete("/:invoiceId", deleteInvoice);
router.post("/:invoiceId/email", emailInvoice);
router.post("/:invoiceId/whatsapp", whatsappInvoice);

export default router;
