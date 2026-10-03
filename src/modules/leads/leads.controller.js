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
        message: "Leads array is required and cannot be empty",
      });
    }

    const results = [];

    for (const lead of leads) {
      const recipientPhone = lead.phone || lead;
      const recipientEmail = lead.email;
      const companyName = lead.name || "Business Owner";

      // Template variable replace (agar koi ho)
      const customizedMessage = (message || "")
        .replace(/{{name}}/g, companyName)
        .replace(/{{company}}/g, companyName);

      if (channel === "whatsapp" && recipientPhone) {
        const sendResult = await sendWhatsAppMessage(
          recipientPhone,
          customizedMessage,
        );
        results.push({
          recipient: recipientPhone,
          channel: "whatsapp",
          ...sendResult,
        });
      } else if (channel === "email" && recipientEmail) {
        const sendResult = await sendEmailMessage(
          recipientEmail,
          templateName || "Strategic Partnership - ECURVE AI",
          customizedMessage,
        );
        results.push({
          recipient: recipientEmail,
          channel: "email",
          ...sendResult,
        });
      } else {
        results.push({
          recipient: recipientPhone || recipientEmail,
          success: false,
          error: "Valid phone or email missing for lead",
        });
      }
    }

    return res.status(200).json({
      success: true,
      channel,
      processed: results.length,
      details: results,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
