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

// 1. City Suggestions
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

// 2. Category Suggestions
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

// 3. Lead Search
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

// 4. 🔥 NAYI API: Generate AI Pitch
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

// 5. 🔥 NAYI API: Send Bulk Outreach (WhatsApp / Email)
export const sendBulkOutreachController = async (req, res) => {
  try {
    const {
      leads = [],
      channel = "whatsapp",
      message,
      templateName,
    } = req.body;

    if (!Array.isArray(leads) || leads.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No leads selected",
      });
    }

    // 🔥 FIX 1: Filter out leads jinki email valid nahi hai
    const validLeads = leads.filter((lead) => {
      if (channel === "email") {
        return (
          lead.email &&
          lead.email !== "Not Available" &&
          lead.email.includes("@")
        );
      }
      if (channel === "whatsapp") {
        return lead.phone && lead.phone !== "Not Available";
      }
      return true;
    });

    if (validLeads.length === 0) {
      return res.status(200).json({
        success: false,
        message: `In leads ke paas koi valid ${channel} contact nahi mila.`,
        processed: 0,
        details: [],
      });
    }

    // 🔥 FIX 2: Parallel execution (Saare mails ek sath 2 second me chale jayenge, no timeout)
    const results = await Promise.all(
      validLeads.map(async (lead) => {
        const companyName = lead.name || "Business Owner";
        const customizedMessage = (message || "")
          .replace(/\{name\}/g, companyName)
          .replace(/\{category\}/g, lead.category || "")
          .replace(/\{rating\}/g, lead.rating || "4.8");

        if (channel === "email") {
          const sendResult = await sendEmailMessage(
            lead.email,
            templateName || "Strategic Partnership - ECURVE AI",
            customizedMessage,
          );
          return { recipient: lead.email, channel: "email", ...sendResult };
        } else {
          const sendResult = await sendWhatsAppMessage(
            lead.phone,
            customizedMessage,
          );
          return { recipient: lead.phone, channel: "whatsapp", ...sendResult };
        }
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
    return res.status(500).json({ success: false, message: err.message });
  }
};
