import { extractLeadsService } from "./leads.service.js";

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
    console.error("Controller Error:", err.message);
    return res.status(500).json({
      success: false,
      message: "Lead extraction failed",
    });
  }
};
