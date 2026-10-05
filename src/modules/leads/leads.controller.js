import { extractLeadsService } from "./leads.service.js";
import { getCitySuggestions } from "../places/places.service.js";
import {
  generatePitchService,
  sendWhatsAppMessage,
  sendEmailMessage,
} from "../outreach/outreach.service.js";

const CATEGORIES_LIST = [
  "Real Estate & Builders",
  "IT & Software Services",
  "Restaurants & Cafes",
  "Dental & Healthcare",
  "Marketing & Advertising",
  "Fitness & Gyms",
  "Law Firms & Advocates",
  "Hotels & Resorts",
  "Schools & Education",
  "Automobile & Dealerships",
  "Interior Designers & Architects",
  "Financial Advisors & CA",
];

// =========================================================================
// 1. City Suggestions API
// =========================================================================
export const getCities = async (req, res) => {
  try {
    const { query = "" } = req.query;
    const cities = await getCitySuggestions(query);
    return res
      .status(200)
      .json({ success: true, count: cities.length, data: cities });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 2. Category Suggestions API
// =========================================================================
export const getCategories = async (req, res) => {
  try {
    const { query = "" } = req.query;
    const filtered = CATEGORIES_LIST.filter((cat) =>
      cat.toLowerCase().includes(query.toLowerCase()),
    );
    return res
      .status(200)
      .json({ success: true, count: filtered.length, data: filtered });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 3. Lead Search API
// =========================================================================
export const getLeads = async (req, res) => {
  try {
    const { city = "Delhi", category = "Real Estate & Builders" } = req.body;
    const data = await extractLeadsService(city, category);
    return res
      .status(200)
      .json({ success: true, count: data.length, data: data });
  } catch (err) {
    return res
      .status(500)
      .json({ success: false, message: "Lead extraction failed" });
  }
};

// =========================================================================
// 4. Gemini AI Pitch Generator API
// =========================================================================
export const generatePitch = async (req, res) => {
  try {
    const { businessName, category, rating = 4.5 } = req.body;

    if (!businessName || !category) {
      return res.status(400).json({
        success: false,
        message: "businessName and category are required",
      });
    }

    const pitch = await generatePitchService(businessName, category, rating);
    return res.status(200).json({ success: true, pitch });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 5. Bulk Outreach Controller (Multer PC Photo + WhatsApp Image/Text + Email)
// =========================================================================
export const sendBulkOutreachController = async (req, res) => {
  try {
    let {
      leads,
      channel = "whatsapp",
      message = "",
      templateName = "ECURVE AI Outreach",
      imageUrl = "", // 👈 WhatsApp Image URL
      mediaUrl = "", // 👈 Backup WhatsApp Media URL
    } = req.body;

    // Form-data parsing
    let parsedLeads = [];
    if (typeof leads === "string") {
      try {
        parsedLeads = JSON.parse(leads);
      } catch (e) {
        parsedLeads = [];
      }
    } else if (Array.isArray(leads)) {
      parsedLeads = leads;
    }

    if (!Array.isArray(parsedLeads) || parsedLeads.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No leads selected for outreach",
      });
    }

    // Computer se aayi hui photo file (Email ke liye Multer)
    const bannerFile = req.file || null;
    const whatsappMedia = imageUrl || mediaUrl || null; // 👈 WhatsApp image handle karne ke liye

    console.log(`\n======================================================`);
    console.log(
      `📁 [Email PC Image]:`,
      bannerFile ? `YES (${bannerFile.originalname})` : `NO IMAGE FILE FOUND`,
    );
    console.log(
      `📱 [WhatsApp Media Link]:`,
      whatsappMedia ? `YES (${whatsappMedia})` : `NO`,
    );
    console.log(
      `📢 [Channel]: ${channel} | Leads count: ${parsedLeads.length}`,
    );
    console.log(`======================================================\n`);

    // Contact filter
    const validLeads = parsedLeads.filter((lead) => {
      const hasEmail =
        lead.email &&
        lead.email !== "Not Available" &&
        lead.email.includes("@");
      const hasPhone = lead.phone && lead.phone !== "Not Available";

      if (channel === "email") return hasEmail;
      if (channel === "whatsapp") return hasPhone;
      if (channel === "both") return hasEmail || hasPhone;
      return true;
    });

    if (validLeads.length === 0) {
      return res.status(200).json({
        success: true,
        message: `Selected leads me se kisi ke paas valid ${channel} contact nahi mila.`,
        processed: 0,
        details: [],
      });
    }

    // Parallel Dispatch
    const results = await Promise.all(
      validLeads.map(async (lead) => {
        const companyName = lead.name || "Business Partner";

        const customizedMessage = (message || "")
          .replace(/\{name\}|\{\{name\}\}|\{Business Name\}/gi, companyName)
          .replace(/\{category\}|\{\{category\}\}/gi, lead.category || "")
          .replace(/\{rating\}|\{\{rating\}\}/gi, String(lead.rating || "4.8"));

        const leadResult = {
          name: companyName,
          channels: {},
        };

        // --- EMAIL OUTREACH (Passing bannerFile) ---
        if (
          (channel === "email" || channel === "both") &&
          lead.email &&
          lead.email.includes("@")
        ) {
          try {
            const emailRes = await sendEmailMessage(
              lead.email,
              templateName || "Strategic Partnership - ECURVE AI",
              customizedMessage,
              bannerFile,
            );
            leadResult.channels.email = emailRes;
          } catch (err) {
            leadResult.channels.email = { success: false, error: err.message };
          }
        }

        // --- WHATSAPP OUTREACH (Passing whatsappMedia link) ---
        if (
          (channel === "whatsapp" || channel === "both") &&
          lead.phone &&
          lead.phone !== "Not Available"
        ) {
          try {
            const waRes = await sendWhatsAppMessage(
              lead.phone,
              customizedMessage,
              whatsappMedia, // 👈 YAHAN WHATSAPP MEDIA LINK PASS KIYA
            );
            leadResult.channels.whatsapp = waRes;
          } catch (err) {
            leadResult.channels.whatsapp = {
              success: false,
              error: err.message,
            };
          }
        }

        return leadResult;
      }),
    );

    return res.status(200).json({
      success: true,
      channel,
      processed: results.length,
      details: results,
    });
  } catch (err) {
    console.error("Outreach Controller Crash Error:", err.message);
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to dispatch outreach sequence",
    });
  }
};
