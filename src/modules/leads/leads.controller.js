import { extractLeadsService } from "./leads.service.js";
import { getCitySuggestions } from "../places/places.service.js";

// Top B2B Categories Pool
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

// 1. City Suggestions Controller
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

// 2. Category Suggestions Controller
export const getCategories = async (req, res) => {
  try {
    const { query = "" } = req.query;

    // Filter categories matching user query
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

// 3. Main Lead Search Controller
export const getLeads = async (req, res) => {
  try {
    const { city = "Delhi", category = "Real Estate & Builders" } = req.body;
    const data = await extractLeadsService(city, category);

    return res.status(200).json({
      success: true,
      count: data.length,
      data: data,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ success: false, message: "Lead extraction failed" });
  }
};
