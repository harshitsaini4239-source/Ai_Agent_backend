import { extractLeadsService } from "./leads.service.js";
import { getCitySuggestions } from "../places/places.service.js";
import {
  generatePitchService,
  sendWhatsAppMessage,
  sendEmailMessage,
} from "../outreach/outreach.service.js";
import { EmailLog } from "../outreach/emailLog.model.js";
import { WhatsAppLog } from "../outreach/whatsappLog.model.js";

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
  "Salons & Spas",
  "Beauty Parlours & Makeup Artists",
  "Hospitals & Clinics",
  "Pharmacies & Medical Stores",
  "Bakeries & Confectioneries",
  "Cafes & Coffee Shops",
  "Wedding Planners & Event Management",
  "Photographers & Videographers",
  "Jewellery Stores",
  "Clothing & Apparel Boutiques",
  "Footwear Stores",
  "Electronics & Mobile Shops",
  "Furniture & Home Decor",
  "Hardware & Building Materials",
  "Plumbers & Electricians",
  "Pest Control Services",
  "Cleaning & Housekeeping Services",
  "Security Guard & Agency Services",
  "Packers & Movers",
  "Car Repair & Mechanic Workshops",
  "Car Wash & Detailing Studios",
  "Travel Agencies & Tour Operators",
  "Coaching Centers & Tuition Classes",
  "Play schools & Daycares",
  "Yoga & Pilates Studios",
  "Physiotherapy Clinics",
  "Ayurvedic & Homeopathic Clinics",
  "Veterinary Clinics & Pet Shops",
  "Catering Services",
  "Tiffin & Meal Delivery Services",
  "Courier & Logistics Services",
  "Printing & Signage Services",
  "Solar Panel Installation & Dealers",
  "CCTV & Security Systems",
  "Web Development & Digital Agencies",
  "CA & Tax Consultants",
  "Insurance Agents & Brokers",
  "Real Estate Agents & Brokers",
  "Co-working Spaces",
  "Hostels & PG Accommodations",
  "Villas & Homestays",
];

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

export const getLeads = async (req, res) => {
  try {
    const { city = "Delhi", category = "Real Estate & Builders" } = req.body;
    const data = await extractLeadsService(city, category);
    return res
      .status(200)
      .json({ success: true, count: data.length, data: data });
  } catch (err) {
    console.error(
      "Lead extraction failed:",
      err.googleStatus || err.code || "UNKNOWN_ERROR",
      err.message,
    );
    return res
      .status(err.googleStatus ? 502 : 500)
      .json({
        success: false,
        message: "Lead extraction failed",
        error: err.googleStatus || err.code || "INTERNAL_ERROR",
      });
  }
};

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

export const sendBulkOutreachController = async (req, res) => {
  try {
    let {
      leads,
      channel = "whatsapp",
      message = "",
      templateName = "ECURVE AI Outreach",
      whatsappTemplateName = "ecurve_intro",
      whatsappTemplateLanguage = "en",
      whatsappTemplateComponents = [],
      imageUrl = "",
      mediaUrl = "",
      instagramLink = "",
      calendarLink = "",
    } = req.body;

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

    const bannerFile = req.file || null;
    const whatsappMedia = imageUrl || mediaUrl || null;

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

    const results = await Promise.all(
      validLeads.map(async (lead) => {
        const companyName = lead.name || "Business Partner";

        let customizedMessage = (message || "")
          .replace(/\{name\}|\{\{name\}\}|\{Business Name\}/gi, companyName)
          .replace(/\{category\}|\{\{category\}\}/gi, lead.category || "")
          .replace(/\{rating\}|\{\{rating\}\}/gi, String(lead.rating || "4.8"));

        if (instagramLink) {
          customizedMessage += `\n\n📸 Instagram: ${instagramLink}`;
        }
        if (calendarLink) {
          customizedMessage += `\n\n📅 Book a Meeting (Calendar): ${calendarLink}`;
        }

        const leadResult = {
          name: companyName,
          channels: {},
        };

        if (
          (channel === "email" || channel === "both") &&
          lead.email &&
          lead.email.includes("@")
        ) {
          try {
            let finalEmailHtml = customizedMessage.replace(/\n/g, "<br>");

            if (instagramLink || calendarLink) {
              finalEmailHtml += `<br><br><div style="margin-top: 20px;">`;
              if (instagramLink) {
                finalEmailHtml += `<a href="${instagramLink}" target="_blank" style="margin-right: 15px; text-decoration: none; display: inline-block;"><img src="https://cdn-icons-png.flaticon.com/512/174/174855.png" width="24" height="24" style="vertical-align: middle; margin-right: 5px;" /> Instagram</a>`;
              }
              if (calendarLink) {
                finalEmailHtml += `<a href="${calendarLink}" target="_blank" style="text-decoration: none; display: inline-block;"><img src="https://cdn-icons-png.flaticon.com/512/2991/2991195.png" width="24" height="24" style="vertical-align: middle; margin-right: 5px;" /> Schedule Meeting</a>`;
              }
              finalEmailHtml += `</div>`;
            }

            const emailRes = await sendEmailMessage(
              lead.email,
              templateName || "Strategic Partnership - ECURVE AI",
              finalEmailHtml,
              bannerFile,
              null,
              null,
              lead.category || "Uncategorized",
            );
            leadResult.channels.email = emailRes;
          } catch (err) {
            leadResult.channels.email = { success: false, error: err.message };
          }
        }

        if (
          (channel === "whatsapp" || channel === "both") &&
          lead.phone &&
          lead.phone !== "Not Available"
        ) {
          let waRes;
          try {
            waRes = await sendWhatsAppMessage(
              lead.phone,
              whatsappTemplateName,
              {
                languageCode: whatsappTemplateLanguage,
                components: whatsappTemplateComponents,
              },
            );
          } catch (err) {
            waRes = {
              success: false,
              error: err.message,
            };
          }

          leadResult.channels.whatsapp = waRes;
          const isSuccess = waRes?.success === true;

          await WhatsAppLog.create({
            phone: lead.phone,
            name: companyName,
            category: lead.category || "Uncategorized",
            message: `WhatsApp template: ${whatsappTemplateName}`,
            messageId: waRes?.data?.messages?.[0]?.id,
            templateName: whatsappTemplateName,
            mediaUrl: null,
            status: isSuccess ? "Success" : "Failed",
            error: isSuccess ? null : waRes?.error || "Send failed",
          });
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
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to dispatch outreach sequence",
    });
  }
};

export const getSentEmailsHistory = async (req, res) => {
  try {
    const logs = await EmailLog.find().sort({ createdAt: -1 });
    const totalSent = await EmailLog.countDocuments({ status: "Success" });

    return res.status(200).json({
      success: true,
      totalSentCount: totalSent,
      count: logs.length,
      data: logs,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to fetch email history",
    });
  }
};

export const getSentWhatsAppHistory = async (req, res) => {
  try {
    const logs = await WhatsAppLog.find({ status: "Success" }).sort({
      createdAt: -1,
    });
    const uniquePhones = [...new Set(logs.map((log) => log.phone))];

    return res.status(200).json({
      success: true,
      totalSentCount: logs.length,
      uniqueNumbersCount: uniquePhones.length,
      uniqueNumbers: uniquePhones,
      data: logs,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || "Failed to fetch WhatsApp history",
    });
  }
};
