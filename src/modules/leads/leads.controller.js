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
// 1. City Suggestions API (Google Places Autocomplete)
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
// 3. Lead Search API (Google Places + Website Scraping + MongoDB)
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
// 5. 🔥 Bulk Outreach Controller (Fast, Parallel & No 60s Timeout)
// =========================================================================
export const sendBulkOutreachController = async (req, res) => {
  try {
    const {
      leads = [],
      channel = "whatsapp",
      message = "",
      templateName = "ECURVE AI Outreach",
    } = req.body;

    if (!Array.isArray(leads) || leads.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No leads selected for outreach",
      });
    }

    // 1. Contact Validation Check
    const validLeads = leads.filter((lead) => {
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

    // Agar kisi bhi lead ke paas valid email/phone nahi hai toh turant return karein
    if (validLeads.length === 0) {
      return res.status(200).json({
        success: true,
        message: `Selected leads me se kisi ke paas valid ${channel} contact nahi mila.`,
        processed: 0,
        details: [],
      });
    }

    console.log(
      `🚀 [OUTREACH START] Sending to ${validLeads.length} leads via channel: ${channel}`,
    );

    // 2. Parallel Dispatch (All leads process concurrently in 2-3 seconds!)
    const results = await Promise.all(
      validLeads.map(async (lead) => {
        const companyName = lead.name || "Business Partner";

        // Smart Template Replacement ({name}, {{name}}, {Business Name})
        const customizedMessage = (message || "")
          .replace(/\{name\}|\{\{name\}\}|\{Business Name\}/gi, companyName)
          .replace(/\{category\}|\{\{category\}\}/gi, lead.category || "")
          .replace(/\{rating\}|\{\{rating\}\}/gi, String(lead.rating || "4.8"));

        const leadResult = {
          name: companyName,
          channels: {},
        };

        // --- EMAIL OUTREACH ---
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
            );
            leadResult.channels.email = emailRes;
          } catch (err) {
            leadResult.channels.email = { success: false, error: err.message };
          }
        }

        // --- WHATSAPP OUTREACH ---
        if (
          (channel === "whatsapp" || channel === "both") &&
          lead.phone &&
          lead.phone !== "Not Available"
        ) {
          try {
            const waRes = await sendWhatsAppMessage(
              lead.phone,
              customizedMessage,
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

    console.log(
      `✅ [OUTREACH COMPLETED] Processed ${results.length} leads successfully.`,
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
